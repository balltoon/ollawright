import { appendFileSync } from 'node:fs'
import type { ExplorationEvent } from './exploration.ts'

const credential = /(?<![\p{L}\p{N}_])((?:password|passwd|passphrase|login|username|credentials?|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|token|secret|парол[ьяе]|логин|токен)["'`]?(?:[ \t]*[:=][ \t]*|[ \t]+(?:is[ \t]+|[—–][ \t]+)?))(["'`«][^"'`»\r\n]+["'`»]|[^\s,;]+)/giu
const authorization = /\b(Bearer|Basic)\s+([a-z0-9._~+/=-]+)/gi
const urlCredentials = /(https?:\/\/)([^\s/@]+@)/gi

export function createGenerationLog(path: string, prompt: string) {
  const known = [
    ...[...prompt.matchAll(credential), ...prompt.matchAll(authorization)].map((match) => match[2].replace(/^["'`«]|["'`»]$/g, '')),
    ...[...prompt.matchAll(urlCredentials)].flatMap((match) => match[2].slice(0, -1).split(':')),
  ].filter(Boolean).sort((left, right) => right.length - left.length)
    .map((secret) => new RegExp(`(?<![\\p{L}\\p{N}_])${secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'gu'))

  function redact(text: string) {
    const cleaned = text.replace(credential, '$1[redacted]').replace(authorization, '$1 [redacted]')
      .replace(urlCredentials, '$1[redacted]@')
    return known.reduce((value, secret) => value.replaceAll(secret, '[redacted]'), cleaned)
  }

  function write(text: string) {
    appendFileSync(path, `${new Date().toISOString()} ${redact(text)}\n`)
  }

  function detail(text: string) {
    return redact(text).split(/\r?\n/).find((line) => line.trim() && line.trim() !== '### Error')?.trim().slice(0, 300) ?? ''
  }

  function event(item: ExplorationEvent) {
    switch (item.type) {
      case 'model-request':
        write(`Ollama POST ${item.path} started.`)
        break
      case 'model-response':
        write(`Ollama POST ${item.path} ended after ${Math.round(item.durationMs)} ms.` +
          (item.path === '/api/chat' ? ` Input tokens: ${item.inputTokens ?? 'unavailable'}. Output tokens: ${item.outputTokens ?? 'unavailable'}. Reason: ${item.reason ?? 'unavailable'}.` : ''))
        break
      case 'tool-call': {
        const { url, id, target, action, key, index, fields } = item.arguments ?? {}
        let address: string | undefined
        if (typeof url === 'string' && URL.canParse(url)) {
          const parsed = new URL(url)
          address = `${parsed.origin}${parsed.pathname}`
        }
        const parameters = {
          url: address, id: typeof id === 'string' && /^TC-\d{3,}$/.test(id) ? id : undefined,
          target: typeof target === 'string' && /^e\d+$/.test(target) ? target : undefined,
          action: typeof action === 'string' && /^(list|new|close|select)$/.test(action) ? action : undefined,
          key: typeof key === 'string' && /^(Enter|Escape|Tab|Space|Arrow\w+)$/.test(key) ? key : undefined,
          index: typeof index === 'number' ? index : undefined,
          fields: Array.isArray(fields) ? fields.length : undefined,
        }
        write(`Tool ${item.name} called. Parameters: ${JSON.stringify(parameters)}`)
        break
      }
      case 'tool-result':
        write(`Tool ${item.name} ${item.isError ? 'failed' : 'succeeded'} after ${Math.round(item.durationMs)} ms.` +
          (item.isError || item.name === 'save_test_case' ? ` ${detail(item.text)}` : ` Text characters: ${item.text.length}. Images: ${item.imageCount}.`))
        break
    }
  }

  return { write, detail, event }
}
