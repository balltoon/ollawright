import { createHash } from 'node:crypto'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { formatTestCase, parseTestCases, validateTestCase } from './manual-test-cases.ts'
import type { ManualTestCase } from './manual-test-cases.ts'
import { chooseMarkdownFile } from './native-file-dialog.ts'
import { readResultFile, replaceTestMarkdown, resultsDirectory, runId } from './result-files.ts'

const revisionOf = (markdown: string) => createHash('sha256').update(markdown).digest('hex')

interface EditRequest {
  revision: string
  originalId: string
  test: ManualTestCase
}

type ResultQuery = { run?: string; file?: string }
class InvalidResult extends Error {}

function relativeFile(root: string, path: string) {
  const file = relative(root, path)
  if (!file || file === '..' || file.startsWith(`..${sep}`) || isAbsolute(file)) {
    throw new InvalidResult('Choose a Markdown file inside results/.')
  }
  return file.split(sep).join('/')
}

async function resolveMarkdown(root: string, file: string) {
  const parts = typeof file === 'string' ? file.split('/') : []
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' || /[\\:\0]/.test(part)) ||
      extname(file).toLowerCase() !== '.md') {
    throw new InvalidResult('Choose a Markdown file inside results/.')
  }
  const path = await realpath(resolve(root, ...parts))
  const canonicalFile = relativeFile(root, path)
  if (extname(path).toLowerCase() !== '.md' || !(await lstat(path)).isFile()) {
    throw new InvalidResult('Choose a Markdown file inside results/.')
  }
  return { path, file: canonicalFile }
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

export function registerTestResultsRoutes(app: FastifyInstance, directory = resultsDirectory, isActive = (_id: string) => false) {
  const directoryPath = resolve(fileURLToPath(directory))
  const saving = new Set<string>()
  let dialog: AbortController | undefined

  async function resultsRoot() {
    if (!(await lstat(directoryPath)).isDirectory()) throw new InvalidResult('results/ must be a local directory.')
    return realpath(directoryPath)
  }

  async function resultSource({ run = '0001', file }: ResultQuery) {
    if (file === undefined && (typeof run !== 'string' || !runId.test(run))) throw new InvalidResult('Invalid result number.')
    const selected = await resolveMarkdown(await resultsRoot(), file ?? `${run}_tests.md`)
    const generatedRun = /^(\d+)_tests\.md$/i.exec(selected.file)?.[1]
    return {
      source: pathToFileURL(selected.path),
      filename: basename(selected.path),
      active: Boolean(generatedRun && isActive(generatedRun)),
    }
  }

  app.post('/api/test-results/choose', { schema: { body: { type: 'object' } } }, async (request, reply) => {
    if (dialog) return reply.code(409).send({ message: 'The system file dialog is already open.' })
    const controller = new AbortController()
    dialog = controller
    try {
      await mkdir(directoryPath, { recursive: true })
      const root = await resultsRoot()
      const selected = await chooseMarkdownFile(root, controller.signal)
      if (selected === null) return reply.code(204).send()
      if (!isAbsolute(selected) || extname(selected).toLowerCase() !== '.md') {
        throw new InvalidResult('Choose a Markdown file inside results/.')
      }
      const { file } = await resolveMarkdown(root, relativeFile(root, await realpath(selected)))
      return { file }
    } catch (error) {
      if (error instanceof InvalidResult) return reply.code(400).send({ message: error.message })
      request.log.error(error)
      const message = error instanceof Error && error.message.startsWith('Could not open the system file dialog')
        ? error.message : 'Could not open the selected Markdown file in results/.'
      return reply.code(503).send({ message })
    } finally {
      dialog = undefined
    }
  })
  app.addHook('preClose', async () => { dialog?.abort() })

  app.get<{ Querystring: ResultQuery }>('/api/test-results', async (request, reply) => {
    const { run = '0001' } = request.query
    reply.header('Cache-Control', 'no-store')
    try {
      const { source, filename, active } = await resultSource(request.query)
      return testDocument(filename, await readResultFile(source), active)
    } catch (error) {
      if (error instanceof InvalidResult) return reply.code(400).send({ message: error.message })
      request.log.error(error)
      const name = request.query.file === undefined ? `${run}_tests.md` : 'the selected Markdown file'
      return reply.code(500).send({ message: `Could not open ${name} in results/. Check that it exists and follows the manual test case format.` })
    }
  })

  app.put<{ Body: EditRequest; Querystring: ResultQuery }>('/api/test-results', async (request, reply) => {
    const edit = request.body
    if (typeof edit?.revision !== 'string' || typeof edit.originalId !== 'string') {
      return reply.code(400).send({ message: 'The test case or file revision is missing.' })
    }
    const conflict = { message: 'The Markdown file changed. Your edits are still here.' }
    let savingFile: string | undefined
    try {
      const { source, filename, active } = await resultSource(request.query)
      if (active) return reply.code(409).send({ message: 'Editing is available after generation ends.' })
      if (saving.has(source.href)) return reply.code(409).send({ message: 'Another save is in progress. Try again.' })
      saving.add(source.href)
      savingFile = source.href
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
      if (error instanceof InvalidResult) return reply.code(400).send({ message: error.message })
      request.log.error(error)
      return reply.code(500).send({ message: 'Could not write the test file. Check that the file is available and writable.' })
    } finally {
      if (savingFile) saving.delete(savingFile)
    }
  })
}
