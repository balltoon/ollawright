import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, openSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { lstat, open, readFile, rename, unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const resultsDirectory = new URL('../results/', import.meta.url)
export const runId = /^(?:0[0-9]{3}|[1-9][0-9]{3,})$/

export function createRunFiles(directory: URL) {
  mkdirSync(directory, { recursive: true })
  if (!lstatSync(dirname(fileURLToPath(new URL('file', directory)))).isDirectory()) {
    throw new Error('Results must be stored in a local directory.')
  }

  let latest = 0n
  for (const name of readdirSync(directory)) {
    const match = /^(\d+)_(?:tests\.md|log\.txt|autotests)$/.exec(name)
    if (match && BigInt(match[1]) > latest) latest = BigInt(match[1])
  }
  const id = String(latest + 1n).padStart(4, '0')
  const tests = new URL(`${id}_tests.md`, directory)
  const log = new URL(`${id}_log.txt`, directory)
  writeFileSync(tests, '', { flag: 'wx' })
  try {
    return { id, tests, log: openSync(log, 'ax') }
  } catch (error) {
    unlinkSync(tests)
    throw error
  }
}

export async function readResultFile(source: URL) {
  if (!(await lstat(dirname(fileURLToPath(source)))).isDirectory() || !(await lstat(source)).isFile()) {
    throw new Error('The result must be a regular file in results/.')
  }
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(source))
}

export async function replaceTestMarkdown(source: URL, before: string, after: string) {
  const temporary = new URL(`.${randomUUID()}.tmp`, source)
  const file = await open(temporary, 'wx')
  let replaced = false
  try {
    try {
      await file.writeFile(after, 'utf8')
      await file.sync()
    } finally {
      await file.close()
    }
    if (await readResultFile(source) !== before) return false
    await rename(temporary, source)
    replaced = true
    return true
  } finally {
    if (!replaced) await unlink(temporary)
  }
}
