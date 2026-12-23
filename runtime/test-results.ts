import { createHash, randomUUID } from 'node:crypto'
import { lstat, open, readFile, rename, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { formatTestCase, parseTestCases, validateTestCase } from './manual-test-cases.ts'
import type { ManualTestCase } from './manual-test-cases.ts'

const filename = '0001_tests.md'
const revisionOf = (markdown: string) => createHash('sha256').update(markdown).digest('hex')

interface EditRequest {
  revision: string
  originalId: string
  test: ManualTestCase
}

function testDocument(markdown: string) {
  return {
    filename,
    markdown,
    revision: revisionOf(markdown),
    tests: parseTestCases(markdown).map(({ test }) => test),
  }
}

export type TestDocument = ReturnType<typeof testDocument>

export function registerTestResultsRoutes(app: FastifyInstance, directory = new URL('../results/', import.meta.url)) {
  const source = new URL(filename, directory)
  const sourceDirectory = dirname(fileURLToPath(source))
  let saving = false

  async function readSource() {
    if (!(await lstat(sourceDirectory)).isDirectory() || !(await lstat(source)).isFile()) {
      throw new Error('The test file must be a regular file in results/.')
    }
    const bytes = await readFile(source)
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  }

  app.get('/api/test-results', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    try {
      return testDocument(await readSource())
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ message: `Could not open ${filename} in results/. Check that it exists and follows the manual test case format.` })
    }
  })

  app.put<{ Body: EditRequest }>('/api/test-results', async (request, reply) => {
    const edit = request.body
    if (typeof edit?.revision !== 'string' || typeof edit.originalId !== 'string') {
      return reply.code(400).send({ message: 'The test case or file revision is missing.' })
    }
    if (saving) return reply.code(409).send({ message: 'Another save is in progress. Try again.' })
    saving = true
    const conflict = { message: 'The Markdown file changed. Your edits are still here.' }
    const temporary = new URL(`.${filename}.${randomUUID()}.tmp`, directory)
    let removeTemporary = false

    try {
      const markdown = await readSource()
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
      if (replacement === formatTestCase(test, newline)) return testDocument(markdown)

      const updated = testDocument(markdown.slice(0, start) + replacement + markdown.slice(end))
      const file = await open(temporary, 'wx')
      removeTemporary = true
      try {
        await file.writeFile(updated.markdown, 'utf8')
        await file.sync()
      } finally {
        await file.close()
      }
      if (await readSource() !== markdown) return reply.code(409).send(conflict)
      await rename(temporary, source)
      removeTemporary = false
      return updated
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ message: `Could not write ${filename}. Check that the file is available and writable.` })
    } finally {
      if (removeTemporary) await unlink(temporary).catch((error) => request.log.error(error))
      saving = false
    }
  })
}
