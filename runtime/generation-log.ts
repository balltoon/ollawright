import { appendFileSync, closeSync } from 'node:fs'
import type { ExplorationEvent } from './exploration.ts'

const credential = /(?<![\p{L}\p{N}_])((?:password|passwd|pwd|passphrase|login|username|credentials?|authorization|cookie|api[_ -]?key|(?:access|refresh)[_ -]?token|token|(?:client[_ -]?)?secret|парол[ьяе]|логин|токен)["'`]?(?:[ \t]*[:=][ \t]*|[ \t]+(?:is[ \t]+|[—–][ \t]+)?))(["'`«][^"'`»\r\n]+["'`»]|[^\s,;]+)/giu
const authorization = /\b(Bearer|Basic)\s+([a-z0-9._~+/=-]+)/gi
const credentialHeader = /\b((?:authorization|(?:set-)?cookie)["']?\s*[:=])[ \t]*[^\r\n]+/gi
const urlCredentials = /(https?:\/\/)([^\s/@]+@)/gi
const urlParameters = /(https?:\/\/[^\s?#<>"'`]+)[?#][^\s<>"'`]*/gi

const sensitiveParameter = /^(?:password|passwd|pwd|passphrase|login|username|credentials?|authorization|(?:set[-_ ]?)?cookie|api[-_ ]?key|(?:access[-_ ]?|refresh[-_ ]?)?token|(?:client[-_ ]?)?secret|парол[ьяе]|логин|токен)$/i
const privateInput = new Map([
  ['browser_type', 'text'],
  ['browser_fill_form', 'value'],
  ['browser_handle_dialog', 'promptText'],
])
const unavailable = 'N/A'
const milliseconds = (nanoseconds?: number) => nanoseconds == null ? unavailable : `${nanoseconds / 1_000_000} ms`

export function createGenerationLog(file: number, prompt: string, usesBrowser: boolean) {
  const known = [...new Set([
    ...[...prompt.matchAll(credential), ...prompt.matchAll(authorization)]
      .map((match) => match[2].replace(/^["'`«]|["'`»]$/g, '')),
    ...[...prompt.matchAll(urlCredentials)].flatMap((match) => match[2].slice(0, -1).split(':')),
  ].filter(Boolean))].sort((left, right) => right.length - left.length)
    .map((secret) => new RegExp(`(?<![\\p{L}\\p{N}_])${secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'gu'))

  const browserInputs = new Set<string>()
  const tokenCounts: { input?: number; output?: number; cached?: number; uncached?: number }[] = []
  let ollamaRequests = 0
  let chatRequests = 0
  let browserCalls = 0
  let browserErrors = 0

  function redact(text: string) {
    const cleaned = text.replace(credentialHeader, '$1 [redacted]')
      .replace(authorization, '$1 [redacted]').replace(credential, '$1[redacted]')
      .replace(urlCredentials, '$1[redacted]@').replace(urlParameters, '$1?[redacted]')
    return known.reduce((value, secret) => value.replaceAll(secret, '[redacted]'), cleaned)
  }

  function redactBrowserText(text: string) {
    for (const value of [...browserInputs].sort((left, right) => right.length - left.length)) {
      text = text.replaceAll(value, '[redacted]')
    }
    return redact(text)
  }

  function parameters(name: string, args: Record<string, unknown>) {
    return JSON.stringify(args, (key, value: unknown) => {
      if (sensitiveParameter.test(key) || key === privateInput.get(name)) {
        if (typeof value === 'string' && value) {
          browserInputs.add(value)
          browserInputs.add(JSON.stringify(value).slice(1, -1))
        }
        return '[redacted]'
      }
      return typeof value === 'string' ? redactBrowserText(value) : value
    }) ?? unavailable
  }

  function append(text: string) {
    appendFileSync(file, `${new Date().toISOString()} ${text}\n`)
  }

  function write(text: string) {
    append(redact(text))
  }

  function event(item: ExplorationEvent) {
    switch (item.type) {
      case 'model-request':
        ollamaRequests++
        if (item.path === '/api/chat') chatRequests++
        write(`Ollama POST ${item.path} started.`)
        break
      case 'model-response': {
        const metrics = item.metrics ?? {}
        const { prompt_eval_count: input, eval_count: output, prompt_eval_cached_count: cached } = metrics
        if (item.path === '/api/chat') {
          tokenCounts.push({ input, output, cached, uncached: input != null && cached != null ? input - cached : undefined })
        }
        write(`Ollama POST ${item.path} took ${Math.round(item.durationMs)} ms.` +
          ` prompt_eval_count: ${input ?? unavailable}. prompt_eval_cached_count: ${cached ?? unavailable}.` +
          ` prompt_eval_duration: ${milliseconds(metrics.prompt_eval_duration)}. eval_count: ${output ?? unavailable}.` +
          ` eval_duration: ${milliseconds(metrics.eval_duration)}. load_duration: ${milliseconds(metrics.load_duration)}.` +
          ` total_duration: ${milliseconds(metrics.total_duration)}. Reason: ${item.reason ?? unavailable}.`)
        break
      }
      case 'tool-call':
        if (usesBrowser && item.name !== 'save_test_case') {
          browserCalls++
          append(`Tool ${redact(item.name)} called. Parameters: ${parameters(item.name, item.arguments)}`)
        } else {
          write(`Tool ${item.name} called.`)
        }
        break
      case 'tool-result': {
        const outcome = item.cancelled ? 'cancelled' : item.isError ? 'failed' : 'succeeded'
        const description = `Tool ${redact(item.name)} ${outcome} in ${Math.round(item.durationMs)} ms.`
        if (usesBrowser && item.name !== 'save_test_case') {
          if (item.isError && !item.cancelled) browserErrors++
          const size = item.resultBytes === undefined ? unavailable : `${item.resultBytes} bytes`
          append(`${description} Result size: ${size}.${item.isError ? ` Error: ${redactBrowserText(item.text) || unavailable}` : ''}`)
        } else {
          write(`${description}${item.name === 'save_test_case' ? ` ${item.text}` : ''}`)
        }
        break
      }
    }
  }

  function summary(firstSaveMs: number | undefined, durationMs: number) {
    function total(key: keyof (typeof tokenCounts)[number]) {
      const reported = tokenCounts.map((counts) => counts[key]).filter((count) => count != null)
      if (!reported.length) return unavailable
      const sum = reported.reduce((sum, count) => sum + count, 0)
      return reported.length === chatRequests ? String(sum) : `${sum} (reported by ${reported.length}/${chatRequests} chat requests)`
    }

    write([
      'Generation summary',
      `Ollama requests: ${ollamaRequests} (chat: ${chatRequests}).`,
      `Playwright calls: ${browserCalls}. Playwright errors: ${browserErrors}.`,
      `Input tokens: ${total('input')}. Output tokens: ${total('output')}.`,
      `Cached input tokens: ${total('cached')}. Uncached input tokens: ${total('uncached')}.`,
      `Time to first saved test case: ${firstSaveMs === undefined ? unavailable : `${firstSaveMs} ms`}.`,
      `Total generation time: ${durationMs} ms.`,
    ].join('\n'))
  }

  return { write, redact, event, summary, close: () => closeSync(file) }
}
