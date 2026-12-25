import type { ToolSession } from './browser-mcp.ts'
import { checkExplorationModel, streamChat } from './ollama.ts'
import type { ChatMessage, OllamaMetrics, ThinkingValue, ToolCall } from './ollama.ts'

export type ModelTask = {
  prompt: string
  model: string
  thinking?: ThinkingValue
  contextWindow: number
}

export type ExplorationEvent =
  | { type: 'tool-call'; name: string; arguments: Record<string, unknown> }
  | { type: 'tool-result'; name: string; text: string; resultBytes?: number; isError: boolean; cancelled: boolean; durationMs: number }
  | { type: 'model-request'; path: '/api/show' | '/api/chat' }
  | { type: 'model-response'; path: '/api/show' | '/api/chat'; metrics?: OllamaMetrics; durationMs: number; reason?: string }

type Emit = (event: ExplorationEvent) => void

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export async function inspectModel(model: string, signal: AbortSignal, emit: Emit) {
  let started: number | undefined
  try {
    return await checkExplorationModel(model, signal, () => {
      emit({ type: 'model-request', path: '/api/show' })
      started = performance.now()
    })
  } finally {
    if (started !== undefined) {
      emit({ type: 'model-response', path: '/api/show', durationMs: performance.now() - started })
    }
  }
}

export async function invokeTool(session: ToolSession, name: string, args: Record<string, unknown>, signal: AbortSignal, emit: Emit) {
  signal.throwIfAborted()
  emit({ type: 'tool-call', name, arguments: args })
  const started = performance.now()
  let text = ''
  let isError = false
  let cancelled = false
  let resultBytes: number | undefined
  const images: string[] = []
  try {
    const result = await session.callTool(name, args)
    isError = result.isError ?? false
    text = result.content.flatMap((part) => {
      if (part.type === 'image') images.push(part.data)
      return part.type === 'text' ? [part.text] : []
    }).join('\n')
    if (result.structuredContent) text = [text, JSON.stringify(result.structuredContent)].filter(Boolean).join('\n')
    resultBytes = Buffer.byteLength(JSON.stringify(result), 'utf8')
  } catch (error) {
    cancelled = signal.aborted
    isError = true
    text = errorMessage(error)
  }
  emit({ type: 'tool-result', name, text, resultBytes, isError, cancelled, durationMs: performance.now() - started })
  signal.throwIfAborted()
  return { text, images, isError }
}

export async function runModel(task: ModelTask, messages: ChatMessage[], session: ToolSession, signal: AbortSignal, emit: Emit) {
  while (true) {
    signal.throwIfAborted()
    const started = performance.now()
    let content = ''
    let thinking = ''
    const toolCalls: ToolCall[] = []
    let done = false

    emit({ type: 'model-request', path: '/api/chat' })
    try {
      for await (const chunk of streamChat({
        model: task.model, messages, tools: session.tools, think: task.thinking,
        options: { num_ctx: task.contextWindow, temperature: 0.6 },
      }, signal)) {
        signal.throwIfAborted()
        if (chunk.error) throw new Error(chunk.error)
        const fragment = chunk.message
        if (fragment?.content) {
          content += fragment.content
        }
        thinking += fragment?.thinking ?? ''
        if (fragment?.tool_calls) toolCalls.push(...fragment.tool_calls)
        if (chunk.done) {
          done = true
          emit({ type: 'model-response', path: '/api/chat', durationMs: performance.now() - started,
            metrics: chunk, reason: chunk.done_reason })
          break
        }
      }
    } finally {
      if (!done) emit({ type: 'model-response', path: '/api/chat', durationMs: performance.now() - started, reason: signal.aborted ? 'cancelled' : 'incomplete' })
    }

    if (!done) throw new Error('Ollama ended the response without a completion frame.')
    signal.throwIfAborted()
    if (!toolCalls.length) return content
    messages.push({ role: 'assistant', content, thinking: thinking || undefined, tool_calls: toolCalls })

    for (const { function: { name, arguments: args } } of toolCalls) {
      const { text, images } = await invokeTool(session, name, args, signal, emit)
      messages.push({ role: 'tool', tool_name: name, content: text, images: images.length ? images : undefined })
    }
  }
}
