import { appendFileSync, closeSync } from 'node:fs'
import type { ExplorationEvent } from './exploration.ts'

const credential = /(?<![\p{L}\p{N}_])((?:password|passwd|pwd|passphrase|login|username|credentials?|authorization|cookie|api[_ -]?key|(?:access|refresh)[_ -]?token|token|(?:client[_ -]?)?secret|парол[ьяе]|логин|токен)["'`]?(?:[ \t]*[:=][ \t]*|[ \t]+(?:is[ \t]+|[—–][ \t]+)?))(["'`«][^"'`»\r\n]+["'`»]|[^\s,;]+)/giu
const authorization = /\b(Bearer|Basic)\s+([a-z0-9._~+/=-]+)/gi
const credentialHeader = /\b((?:authorization|(?:set-)?cookie)["']?\s*[:=])[ \t]*[^\r\n]+/gi
const urlCredentials = /(https?:\/\/)([^\s/@]+@)/gi
const urlParameters = /(https?:\/\/[^\s?#<>"'`]+)[?#][^\s<>"'`]*/gi

export function createGenerationLog(file: number, prompt: string) {
  const known = [...new Set([
    ...[...prompt.matchAll(credential), ...prompt.matchAll(authorization)]
      .map((match) => match[2].replace(/^["'`«]|["'`»]$/g, '')),
    ...[...prompt.matchAll(urlCredentials)].flatMap((match) => match[2].slice(0, -1).split(':')),
  ].filter(Boolean))].sort((left, right) => right.length - left.length)
    .map((secret) => new RegExp(`(?<![\\p{L}\\p{N}_])${secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'gu'))

  function redact(text: string) {
    const cleaned = text.replace(credentialHeader, '$1 [redacted]')
      .replace(authorization, '$1 [redacted]').replace(credential, '$1[redacted]')
      .replace(urlCredentials, '$1[redacted]@').replace(urlParameters, '$1?[redacted]')
    return known.reduce((value, secret) => value.replaceAll(secret, '[redacted]'), cleaned)
  }

  function write(text: string) {
    appendFileSync(file, `${new Date().toISOString()} ${redact(text)}\n`)
  }

  function event(item: ExplorationEvent) {
    switch (item.type) {
      case 'model-request':
        write(`Ollama POST ${item.path} started.`)
        break
      case 'model-response':
        write(`Ollama POST ${item.path} took ${Math.round(item.durationMs)} ms.` +
          (item.path === '/api/chat' ? ` Input tokens: ${item.inputTokens ?? 'unavailable'}. Output tokens: ${item.outputTokens ?? 'unavailable'}. Reason: ${item.reason ?? 'unavailable'}.` : ''))
        break
      case 'tool-call': {
        const { url, target, action, index, fields } = item.arguments ?? {}
        const parameters = {
          origin: typeof url === 'string' ? URL.parse(url)?.origin : undefined,
          target: typeof target === 'string' && /^e\d+$/.test(target) ? target : undefined,
          action: typeof action === 'string' && /^(list|new|close|select)$/.test(action) ? action : undefined,
          index: typeof index === 'number' ? index : undefined,
          fields: Array.isArray(fields) ? fields.length : undefined,
        }
        write(`Tool ${item.name} called. ${JSON.stringify(parameters)}`)
        break
      }
      case 'tool-result':
        write(`Tool ${item.name} ${item.isError ? 'failed' : 'succeeded'} in ${Math.round(item.durationMs)} ms.` +
          (item.name === 'save_test_case' ? ` ${item.text}` : ` Text characters: ${item.text.length}. Images: ${item.imageCount}.`))
        break
    }
  }

  return { write, redact, event, close: () => closeSync(file) }
}
