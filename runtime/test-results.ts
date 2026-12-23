import { createHash } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { editTestMarkdown, parseTestCases } from './manual-test-cases.ts'
import type { ManualTestCase } from './manual-test-cases.ts'
import { readResultFile, replaceTestMarkdown, resultsDirectory, runId } from './result-files.ts'

const revisionOf = (markdown: string) => createHash('sha256').update(markdown).digest('hex')

export interface EditRequest {
  revision: string
  originalId: string
  test: ManualTestCase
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
  const saving = new Set<string>()

  app.get<{ Querystring: { run?: string } }>('/api/test-results', async (request, reply) => {
    const { run = '0001' } = request.query
    if (typeof run !== 'string' || !runId.test(run)) return reply.code(400).send({ message: 'Invalid result number.' })
    const filename = `${run}_tests.md`
    const active = isActive(run)
    reply.header('Cache-Control', 'no-store')
    try {
      return testDocument(filename, await readResultFile(new URL(filename, directory)), active)
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ message: `Could not open ${filename} in results/. Check that it exists and follows the manual test case format.` })
    }
  })

  app.put<{ Body: EditRequest; Querystring: { run?: string } }>('/api/test-results', async (request, reply) => {
    const { run = '0001' } = request.query
    if (typeof run !== 'string' || !runId.test(run)) return reply.code(400).send({ message: 'Invalid result number.' })
    const filename = `${run}_tests.md`
    const source = new URL(filename, directory)
    const edit = request.body
    if (typeof edit?.revision !== 'string' || typeof edit.originalId !== 'string') {
      return reply.code(400).send({ message: 'The test case or file revision is missing.' })
    }
    if (isActive(run)) return reply.code(409).send({ message: 'Editing is available after generation ends.' })
    if (saving.has(run)) return reply.code(409).send({ message: 'Another save is in progress. Try again.' })
    saving.add(run)
    const conflict = { message: 'The Markdown file changed. Your edits are still here.' }

    try {
      const markdown = await readResultFile(source)
      if (revisionOf(markdown) !== edit.revision) {
        return reply.code(409).send(conflict)
      }
      const result = editTestMarkdown(markdown, edit.originalId, edit.test)
      if (result.markdown === undefined) return reply.code(400).send({ message: result.error })
      const updated = testDocument(filename, result.markdown, false)
      if (updated.markdown === markdown) return updated
      if (!await replaceTestMarkdown(source, markdown, updated.markdown)) return reply.code(409).send(conflict)
      return updated
    } catch (error) {
      request.log.error(error)
      return reply.code(500).send({ message: `Could not write ${filename}. Check that the file is available and writable.` })
    } finally {
      saving.delete(run)
    }
  })
}
