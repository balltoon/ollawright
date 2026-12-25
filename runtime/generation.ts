import { lstat, readFile, readdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { applicationUrl, withBrowserTools } from './browser-mcp.ts'
import type { ToolSession } from './browser-mcp.ts'
import { errorMessage, inspectModel, invokeTool, runModel } from './exploration.ts'
import type { ModelTask } from './exploration.ts'
import { createGenerationLog } from './generation-log.ts'
import { parseTestCases } from './manual-test-cases.ts'
import { createRunFiles, readResultFile, replaceTestMarkdown, resultsDirectory, runId } from './result-files.ts'

type GenerationInput = ModelTask & { applicationUrl?: string; techniques: string[] }
export type TestDesignTechnique = { filename: string; name: string }

const techniquesDirectory = fileURLToPath(new URL('../few-shots/', import.meta.url))

export type GenerationJob = {
  id: string
  status: 'running' | 'stopping' | 'completed' | 'cancelled' | 'error' | 'empty'
  startedAt: number
  finishedAt?: number
  count: number
  reason?: string
}

export function generationActive(job: GenerationJob | null | undefined) {
  return job?.status === 'running' || job?.status === 'stopping'
}

const inputSchema = {
  type: 'object',
  required: ['prompt', 'model', 'contextWindow', 'techniques'],
  properties: {
    prompt: { type: 'string', minLength: 1 },
    model: { type: 'string', minLength: 1 },
    thinking: {},
    contextWindow: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    applicationUrl: { type: 'string' },
    techniques: { type: 'array', uniqueItems: true, items: { type: 'string' } },
  },
}

const saveTool = { type: 'function' as const, function: {
  name: 'save_test_case',
  description: 'Save one complete manual functional test case as Markdown.',
  parameters: {
    type: 'object' as const,
    required: ['markdown'],
    properties: { markdown: { type: 'string' } },
  },
} }

async function listTechniques(): Promise<TestDesignTechnique[]> {
  const entries = await readdir(techniquesDirectory, { withFileTypes: true })
  return entries.filter((entry) => entry.isFile() && extname(entry.name).toLowerCase() === '.md')
    .map(({ name: filename }) => {
      const stem = filename.slice(0, -3)
      const words = stem.replace(/[-_]+/g, ' ').trim() || stem
      return { filename, name: words.charAt(0).toUpperCase() + words.slice(1) }
    })
    .sort((left, right) => left.name.localeCompare(right.name, 'en') || left.filename.localeCompare(right.filename, 'en'))
}

async function loadTechniques(filenames: string[]) {
  if (!filenames.length) return []
  const available = new Map((await listTechniques()).map((technique) => [technique.filename, technique]))
  return Promise.all(filenames.map(async (filename) => {
    const technique = available.get(filename)
    if (!technique) throw new Error(`Technique ${filename} is unavailable.`)
    const source = join(techniquesDirectory, technique.filename)
    if (!(await lstat(source)).isFile()) throw new Error(`Technique ${filename} is unavailable.`)
    return { name: technique.name, markdown: await readFile(source, 'utf8') }
  }))
}

export function registerGenerationRoutes(app: FastifyInstance, directory = resultsDirectory) {
  let job: GenerationJob | null = null
  let active: { controller: AbortController; finished: Promise<void> } | undefined
  const isActive = (id: string) => job?.id === id && generationActive(job)

  app.get('/api/techniques', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    try {
      return await listTechniques()
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ message: 'Could not read the test design techniques.' })
    }
  })
  app.get('/api/generation', async (_request, reply) => reply.header('Cache-Control', 'no-store').send(job))
  app.post<{ Body: GenerationInput }>('/api/generation/start', { schema: { body: inputSchema } }, async (request, reply) => {
    if (active) return reply.code(409).send({ message: 'A generation job is already active.' })
    const task = request.body
    if (!task.prompt.trim() || !task.model.trim()) return reply.code(400).send({ message: 'Enter a prompt and select a model.' })
    if (task.thinking !== undefined && typeof task.thinking !== 'boolean' && typeof task.thinking !== 'string') {
      return reply.code(400).send({ message: 'Thinking must be a boolean or a model-defined mode.' })
    }
    let url: URL | undefined
    try {
      if (task.applicationUrl?.trim()) url = applicationUrl(task.applicationUrl)
    } catch (error) {
      return reply.code(400).send({ message: errorMessage(error) })
    }
    let files: ReturnType<typeof createRunFiles>
    try {
      files = createRunFiles(directory)
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ message: 'Could not create the generation files in results/.' })
    }
    const controller = new AbortController()
    const current: GenerationJob = { id: files.id, status: 'running', startedAt: Date.now(), count: 0 }
    job = current
    const finished = Promise.resolve().then(async () => {
      const signal = controller.signal
      const log = createGenerationLog(files.log, task.prompt, Boolean(url))
      let markdown = ''
      let firstSaveMs: number | undefined
      let writeFailure: Error | undefined
      let status: GenerationJob['status'] = 'completed'
      let reason: string | undefined
      try {
        log.write(`Generation ${current.id} started. Model: ${task.model}. Thinking: ${JSON.stringify(task.thinking) ?? 'unavailable'}. Context window: ${task.contextWindow}.`)
        log.write(`Application URL: ${url?.href ?? 'none'}\nUser prompt:\n${task.prompt}`)
        const [instruction, techniques] = await Promise.all([
          readFile(new URL('../prompts/test-generation.md', import.meta.url), 'utf8'),
          loadTechniques(task.techniques),
        ])
        if (!instruction.trim()) throw new Error('The system instruction is empty.')
        log.write(`System instruction:\n${instruction}`)
        log.write(`Test design techniques in context: ${techniques.map(({ name }) => name).join(', ') || 'none'}.`)
        const system = [instruction, url && `Application URL: ${url.href}`,
          techniques.length > 0 && `Selected test design techniques:\n\n${techniques.map((item) => item.markdown).join('\n\n')}`,
        ].filter(Boolean).join('\n\n')
        const vision = await inspectModel(task.model, signal, log.event)

        async function save(args: Record<string, unknown>) {
          const result = (text: string, isError = false) => ({ content: [{ type: 'text' as const, text }], isError })
          const text = args?.markdown
          if (typeof text !== 'string' || !text.trim()) return result('Provide one complete test case in markdown.', true)
          let cases: ReturnType<typeof parseTestCases>
          try { cases = parseTestCases(text.trim()) } catch (error) { return result(errorMessage(error), true) }
          if (cases.length !== 1) return result('Save exactly one test case per call.', true)
          const expected = `TC-${String(current.count + 1).padStart(3, '0')}`
          if (cases[0].test.id !== expected) return result(`The next test case ID must be ${expected}.`, true)
          const updated = `${markdown}${markdown ? '\n' : ''}${text.trim()}\n`
          try {
            if (!await replaceTestMarkdown(files.tests, markdown, updated)) throw new Error('The result file changed during generation.')
            markdown = updated
            current.count++
            if (current.count === 1) {
              firstSaveMs = Date.now() - current.startedAt
              log.write(`First test case saved after ${firstSaveMs} ms.`)
            }
            return result(`Saved ${expected}.`)
          } catch (error) {
            writeFailure = new Error('Could not save the test case in results/.', { cause: error })
            controller.abort(writeFailure)
            throw writeFailure
          }
        }

        async function generate(browser?: ToolSession) {
          if (url && browser) {
            const opened = await invokeTool(browser, 'browser_navigate', { url: url.href }, signal, log.event)
            if (opened.isError) throw new Error('Could not open the Application URL in the browser.')
          }
          const session: ToolSession = {
            tools: [saveTool, ...(browser?.tools ?? [])],
            async callTool(name, args) {
              if (name === saveTool.function.name) return save(args)
              if (browser) return browser.callTool(name, args)
              throw new Error('This tool is unavailable.')
            },
          }
          return runModel(task, [{ role: 'system', content: system }, { role: 'user', content: task.prompt }], session, signal, log.event)
        }

        const final = url ? await withBrowserTools(url, vision, signal, generate) : await generate()
        signal.throwIfAborted()
        if (!current.count) {
          status = 'empty'
          if (final.trim() && !/^`{3}|^### /m.test(final)) reason = log.redact(final.trim())
        }
      } catch (error) {
        status = signal.aborted && !writeFailure ? 'cancelled' : 'error'
        reason = log.redact(errorMessage(writeFailure ?? error))
      } finally {
        current.finishedAt = Date.now()
        try {
          try {
            const durationMs = current.finishedAt - current.startedAt
            log.write(`Generation ${status}. Saved test cases: ${current.count}. Duration: ${durationMs} ms.${reason && status !== 'empty' ? ` ${reason}` : ''}`)
            log.summary(firstSaveMs, durationMs)
          } finally {
            log.close()
          }
        } catch (error) {
          request.log.error(error)
          status = 'error'
          reason = 'Could not write the generation log.'
        }
        current.status = status
        current.reason = reason
        active = undefined
      }
    })
    active = { controller, finished }
    return reply.code(202).send(current)
  })

  async function stop() {
    if (active && job) {
      job.status = 'stopping'
      active.controller.abort(new Error('Generation was stopped.'))
      await active.finished
    }
    return job
  }

  app.post<{ Body: { id: string } }>('/api/generation/stop', {
    schema: { body: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } },
  }, async (request, reply) => {
    if (request.body.id !== job?.id) return reply.code(409).send({ message: 'The generation job has changed.' })
    return stop()
  })
  app.get<{ Params: { id: string } }>('/api/generation/log/:id', async (request, reply) => {
    const { id } = request.params
    if (!runId.test(id)) return reply.code(400).send({ message: 'Invalid result number.' })
    const filename = `${id}_log.txt`
    const running = isActive(id)
    reply.header('Cache-Control', 'no-store')
    try {
      return { filename, text: await readResultFile(new URL(filename, directory)), active: running }
    } catch {
      return reply.code(404).send({ message: `Could not open ${filename} in results/.` })
    }
  })
  app.addHook('preClose', async () => { await stop() })
  return isActive
}
