import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { ThinkingValue } from './ollama.ts'
import { createRunFiles } from './generation-files.ts'
import { promptApplicationUrl, readSelectedTechniques } from './generation-input.ts'
import { createGenerationLog } from './generation-log.ts'

type GenerationInput = {
  prompt: string
  model: string
  thinking?: ThinkingValue
  contextWindow: number
  techniques: string[]
}

export type GenerationJob = {
  id: string
  status: 'running' | 'stopping' | 'completed' | 'cancelled' | 'error' | 'empty'
  startedAt: number
  finishedAt?: number
  pairCount: number
  reason?: string
}

const inputSchema = {
  type: 'object', required: ['prompt', 'model', 'contextWindow', 'techniques'],
  properties: {
    prompt: { type: 'string', minLength: 1 }, model: { type: 'string', minLength: 1 },
    thinking: {},
    contextWindow: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
    techniques: { type: 'array', items: { type: 'string' } },
  },
}

const instructionPath = new URL('../prompts/test-generation.md', import.meta.url)

export function registerGenerationRoutes(app: FastifyInstance, directory = fileURLToPath(new URL('../results/', import.meta.url))) {
  let job: GenerationJob | null = null
  let active: { controller: AbortController; finished: Promise<void> } | undefined

  app.get('/api/generation', async () => job)
  app.post<{ Body: GenerationInput }>('/api/generation/start', { schema: { body: inputSchema } }, async (request, reply) => {
    if (active) return reply.code(409).send({ message: 'A generation job is already active.' })
    const { prompt, model, thinking, contextWindow, techniques } = request.body
    if (!prompt.trim() || !model.trim()) return reply.code(400).send({ message: 'Enter a prompt and select a model.' })
    if (thinking !== undefined && typeof thinking !== 'boolean' && typeof thinking !== 'string') {
      return reply.code(400).send({ message: 'The thinking setting must be a boolean or a model-defined mode.' })
    }

    let applicationUrl: string
    try { applicationUrl = promptApplicationUrl(prompt) }
    catch (error) { return reply.code(400).send({ message: (error as Error).message }) }

    const files = createRunFiles(directory)
    const log = createGenerationLog(files.log, prompt)
    const controller = new AbortController()
    const current: GenerationJob = { id: files.id, status: 'running', startedAt: Date.now(), pairCount: 0 }
    job = current
    const finished = Promise.resolve().then(async () => {
      let status: GenerationJob['status'] = 'completed'
      let reason: string | undefined
      try {
        log.write(`Generation ${current.id} started. Model: ${model}. Thinking: ${JSON.stringify(thinking) ?? 'unavailable'}. Context window: ${contextWindow}.`)
        log.write(`Application origin: ${new URL(applicationUrl).origin}`)
        log.write(`User prompt:\n${prompt}`)
        files.prepare()
        const instruction = readFileSync(instructionPath, 'utf8')
        if (!instruction.trim()) throw new Error('The generation instruction is empty.')
        const documents = readSelectedTechniques(techniques)
        let firstChat = true
        const final = await app.explore({ prompt, applicationUrl, model, thinking, contextWindow }, {
          signal: controller.signal,
          generation: {
            instruction, techniques: documents,
            saveTestCase(args) {
              const id = files.save(args)
              current.pairCount++
              return `Saved test pair ${id}.`
            },
          },
          onEvent(event) {
            if (firstChat && event.type === 'model-request' && event.path === '/api/chat') {
              firstChat = false
              log.write(`Test design techniques in request: ${documents.length ? documents.map(({ name }) => name).join(', ') : 'none'}.`)
            }
            log.event(event)
          },
        })
        if (!current.pairCount) {
          status = 'empty'
          reason = 'The model finished without saving any test pairs.'
          if (!/```|^\s*(?:import\s|test\(|export\s|### )/m.test(final)) {
            const explanation = log.detail(final)
            if (explanation) log.write(`Model reported: ${explanation}`)
          }
        }
      } catch (error) {
        status = controller.signal.aborted ? 'cancelled' : 'error'
        reason = log.detail(error instanceof Error ? error.message : String(error)) || 'Generation failed.'
      } finally {
        current.finishedAt = Date.now()
        try {
          log.write(`Generation ${status}. Saved pairs: ${current.pairCount}. Duration: ${current.finishedAt - current.startedAt} ms.${reason ? ` ${reason}` : ''}`)
        } catch (error) {
          status = 'error'
          reason = `Could not write the generation log. ${log.detail(String(error))}`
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

  app.post('/api/generation/stop', stop)
  app.addHook('preClose', async () => { await stop() })
}
