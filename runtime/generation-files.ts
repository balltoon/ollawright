import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const template = new URL('../templates/playwright/', import.meta.url)
const templateFiles = ['playwright.config.ts', 'package.json', 'package-lock.json', 'README.md']

export function createRunFiles(directory: string) {
  mkdirSync(directory, { recursive: true })
  if (!lstatSync(directory).isDirectory()) throw new Error('Results must be stored in a local directory.')
  let maximum = 0n
  for (const name of readdirSync(directory)) {
    const match = /^(\d+)_(?:tests\.md|log\.txt|autotests)$/.exec(name)
    if (match && BigInt(match[1]) > maximum) maximum = BigInt(match[1])
  }
  const id = String(maximum + 1n).padStart(4, '0')
  const log = join(directory, `${id}_log.txt`)
  const manual = join(directory, `${id}_tests.md`)
  const project = join(directory, `${id}_autotests`)
  const tests = join(project, 'tests')
  writeFileSync(log, '', { flag: 'wx' })

  function prepare() {
    writeFileSync(manual, '', { flag: 'wx' })
    mkdirSync(project)
    mkdirSync(tests)
    for (const name of templateFiles) copyFileSync(new URL(name, template), join(project, name))
  }

  const saved = new Set<string>()
  function save(args: Record<string, unknown>) {
    const { id: caseId, markdown, code } = args ?? {}
    if (typeof caseId !== 'string' || !/^TC-\d{3,}$/.test(caseId) || typeof markdown !== 'string' ||
        typeof code !== 'string' || !markdown.trim() || !code.trim()) {
      throw new Error('Provide a test case ID, its full Markdown, and its full TypeScript source.')
    }
    const headings = [...markdown.trim().matchAll(/^### (TC-\d{3,}) — \S.*$/gm)]
    if (headings.length !== 1 || headings[0].index !== 0 || headings[0][1] !== caseId) {
      throw new Error('The Markdown must contain one test case whose heading matches the supplied ID.')
    }
    const spec = join(tests, `${caseId}.spec.ts`)
    if (saved.has(caseId) || existsSync(spec)) throw new Error(`Test case ${caseId} has already been saved.`)

    // Stage both files first. The existing Markdown is replaced only after the new spec is in place.
    const stagingId = randomUUID()
    const stagedManual = join(directory, `.${id}-${stagingId}.tmp`)
    const stagedSpec = join(tests, `.${stagingId}.tmp`)
    let specPublished = false
    try {
      const previous = readFileSync(manual, 'utf8')
      writeFileSync(stagedManual, `${previous}${previous ? '\n' : ''}${markdown.trim()}\n`, { flag: 'wx' })
      writeFileSync(stagedSpec, code, { flag: 'wx' })
      renameSync(stagedSpec, spec)
      specPublished = true
      renameSync(stagedManual, manual)
    } catch (error) {
      const cleanupErrors: unknown[] = []
      for (const path of specPublished ? [spec, stagedSpec, stagedManual] : [stagedSpec, stagedManual]) {
        try { rmSync(path, { force: true }) } catch (cause) { cleanupErrors.push(cause) }
      }
      if (cleanupErrors.length) throw new AggregateError([error, ...cleanupErrors], 'The test pair write and cleanup failed.')
      throw error
    }
    saved.add(caseId)
    return caseId
  }

  return { id, log, prepare, save }
}
