import { createHash } from 'node:crypto'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { formatTestCase, parseTestCases, validateTestCase } from './manual-test-cases.ts'
import type { ManualTestCase } from './manual-test-cases.ts'
import { pickMarkdown } from './markdown-picker.ts'
import { readResultFile, replaceTestMarkdown, resultsDirectory, runId } from './result-files.ts'

const revisionOf = (markdown: string) => createHash('sha256').update(markdown).digest('hex')

interface EditRequest {
  revision: string
  originalId: string
  test: ManualTestCase
}

type ResultsQuery = { run?: string; file?: string }
class SelectionError extends Error {}
const unreadable = 'Unable to read the selected file.'

function requireMarkdown(filename: string) {
  if (extname(filename).toLowerCase() !== '.md') throw new SelectionError('Only Markdown (.md) files are supported.')
}

function pathInResults(root: string, path: string) {
  const name = relative(root, path)
  if (!name || name === '..' || name.startsWith(`..${sep}`) || isAbsolute(name)) throw new SelectionError(unreadable)
  return name.split(sep).join('/')
}

async function selectedSource(root: string, path: string) {
  requireMarkdown(path)
  const target = await realpath(path).catch(() => { throw new SelectionError(unreadable) })
  const file = pathInResults(root, target)
  requireMarkdown(file)
  return { source: pathToFileURL(target), filename: basename(target), file, run: /^(\d+)_tests\.md$/i.exec(file)?.[1] }
}

function testDocument(filename: string, markdown: string, active: boolean) {
  return {
    filename,
    markdown,
    revision: revisionOf(markdown),
    tests: markdown.trim() ? parseTestCases(markdown).map(({ test }) => test) : [],
    active,
  }
}

export type TestDocument = ReturnType<typeof testDocument>

async function readSelectedDocument(source: URL, filename: string, active: boolean) {
  const markdown = await readResultFile(source).catch(() => { throw new SelectionError(unreadable) })
  if (!markdown.trim()) throw new SelectionError('The selected file is empty.')
  try {
    return testDocument(filename, markdown, active)
  } catch {
    throw new SelectionError('Unsupported test case format.')
  }
}

export function registerTestResultsRoutes(app: FastifyInstance, directory = resultsDirectory, isActive = (_id: string) => false) {
  const saving = new Set<string>()
  const resultsPath = resolve(fileURLToPath(directory))
  let dialog: AbortController | undefined

  async function resultsRoot() {
    try {
      if (!(await lstat(resultsPath)).isDirectory()) throw new Error('Invalid results directory.')
      return await realpath(resultsPath)
    } catch {
      throw new SelectionError(unreadable)
    }
  }

  async function sourceFor({ run = '0001', file }: ResultsQuery) {
    if (file === undefined) {
      if (typeof run !== 'string' || !runId.test(run)) throw new SelectionError('Invalid result number.')
      const filename = `${run}_tests.md`
      return { source: new URL(filename, directory), filename, run }
    }
    if (typeof file !== 'string' || isAbsolute(file) || file.includes('\0') || (sep === '\\' && file.includes(':'))) {
      throw new SelectionError(unreadable)
    }
    const root = await resultsRoot()
    const path = resolve(root, file)
    pathInResults(root, path)
    return selectedSource(root, path)
  }

  app.post('/api/test-results/choose', { schema: { body: { type: 'object' } } }, async (request, reply) => {
    if (dialog) return reply.code(409).send({ message: 'The native file dialog is already open.' })
    const controller = new AbortController()
    dialog = controller
    const abort = () => controller.abort()
    reply.raw.once('close', abort)
    try {
      await mkdir(resultsPath, { recursive: true }).catch(() => { throw new SelectionError(unreadable) })
      const root = await resultsRoot()
      const path = await pickMarkdown(root, controller.signal)
      if (path === null) return { file: null }
      if (!isAbsolute(path)) throw new SelectionError(unreadable)
      const { source, filename, file } = await selectedSource(root, path)
      await readSelectedDocument(source, filename, false)
      return { file }
    } catch (error) {
      if (error instanceof SelectionError) return reply.code(400).send({ message: error.message })
      request.log.error(error)
      return reply.code(503).send({ message: error instanceof Error ? error.message : 'Could not open the native file dialog.' })
    } finally {
      reply.raw.off('close', abort)
      dialog = undefined
    }
  })
  app.addHook('preClose', async () => { dialog?.abort() })

  app.get<{ Querystring: ResultsQuery }>('/api/test-results', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    try {
      const { filename, source, run } = await sourceFor(request.query)
      const active = run !== undefined && isActive(run)
      if (request.query.file !== undefined) return await readSelectedDocument(source, filename, active)
      return testDocument(filename, await readResultFile(source), active)
    } catch (error) {
      if (error instanceof SelectionError) return reply.code(400).send({ message: error.message })
      request.log.error(error)
      return reply.code(500).send({ message: `Could not open ${request.query.run ?? '0001'}_tests.md in results/. Check that it exists and follows the manual test case format.` })
    }
  })

  app.put<{ Body: EditRequest; Querystring: ResultsQuery }>('/api/test-results', async (request, reply) => {
    const edit = request.body
    if (typeof edit?.revision !== 'string' || typeof edit.originalId !== 'string') {
      return reply.code(400).send({ message: 'The test case or file revision is missing.' })
    }
    let key: string | undefined
    const conflict = { message: 'The Markdown file changed. Your edits are still here.' }

    try {
      const { filename, source, run } = await sourceFor(request.query)
      if (run !== undefined && isActive(run)) return reply.code(409).send({ message: 'Editing is available after generation ends.' })
      const fileKey = run ?? source.href
      if (saving.has(fileKey)) return reply.code(409).send({ message: 'Another save is in progress. Try again.' })
      saving.add(fileKey)
      key = fileKey
      const markdown = await readResultFile(source)
      if (revisionOf(markdown) !== edit.revision) {
        return reply.code(409).send(conflict)
      }
      const cases = parseTestCases(markdown)
      const selected = cases.find(({ test }) => test.id === edit.originalId)
      if (!selected) return reply.code(400).send({ message: 'The test case could not be found.' })
      const error = validateTestCase(edit.test, selected.test.steps.length)
      if (error) return reply.code(400).send({ message: error })
      if (cases.some(({ test }) => test.id !== edit.originalId && test.id === edit.test.id)) {
        return reply.code(400).send({ message: `${edit.test.id} is already in use.` })
      }

      const { start, end, test } = selected
      const newline = markdown.slice(start, end).includes('\r\n') ? '\r\n' : '\n'
      const replacement = formatTestCase(edit.test, newline)
      if (replacement === formatTestCase(test, newline)) return testDocument(filename, markdown, false)

      const updated = testDocument(filename, markdown.slice(0, start) + replacement + markdown.slice(end), false)
      if (!await replaceTestMarkdown(source, markdown, updated.markdown)) return reply.code(409).send(conflict)
      return updated
    } catch (error) {
      if (error instanceof SelectionError) return reply.code(400).send({ message: error.message })
      request.log.error(error)
      return reply.code(500).send({ message: 'Could not write the test file. Check that the file is available and writable.' })
    } finally {
      if (key !== undefined) saving.delete(key)
    }
  })
}
