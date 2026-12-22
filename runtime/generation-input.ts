import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applicationUrl } from './browser-mcp.ts'

const techniquesDirectory = fileURLToPath(new URL('../few-shots/', import.meta.url))

// An address starts at a word boundary and is never taken from an email or another URL's path.
const addresses = /(?<![\p{L}\p{N}_@./:-])(?:https?:\/\/[^\s<>"'`«»]+|(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\]|(?:[a-z\d-]+\.)+[a-z]{2,63}|[a-z][a-z\d-]*(?=:\d+))(?::\d+)?(?:[/?#][^\s<>"'`«»]*)?(?![\p{L}\p{N}_@:-]))/giu

export function promptApplicationUrl(prompt: string) {
  const targets = new Map<string, string>()
  for (const match of prompt.matchAll(addresses)) {
    let address = match[0].replace(/[),.;!?…}]+$/u, '')
    if (address.endsWith(']') && !address.includes('[')) address = address.slice(0, -1)
    if (!/^https?:\/\//i.test(address)) address = `http://${address}`
    // Invalid and credential-bearing addresses cannot authorize browser access.
    let target: URL
    try { target = applicationUrl(address) } catch { throw new Error('The prompt contains an invalid application address.') }
    if (!targets.has(target.origin)) targets.set(target.origin, target.href)
  }
  if (targets.size !== 1) throw new Error('Specify one unambiguous application address in the prompt.')
  return [...targets.values()][0]
}

export function readSelectedTechniques(names: string[]) {
  if (!names.length) return []
  const available = new Set(readdirSync(techniquesDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md')).map((entry) => entry.name))

  return [...new Set(names)].map((name) => {
    if (!available.has(name)) throw new Error('A selected test design technique is unavailable.')
    return { name, text: readFileSync(join(techniquesDirectory, name), 'utf8') }
  })
}
