import { applicationUrl, withBrowserTools } from './browser-mcp.ts'
import type { ToolSession } from './browser-mcp.ts'
import { checkExplorationModel, streamChat } from './ollama.ts'
import type { ChatMessage, ThinkingValue, ToolCall } from './ollama.ts'

export type ModelTask = {
  prompt: string
  model: string
  thinking?: ThinkingValue
  contextWindow: number
}

export type ExplorationTask = ModelTask & { applicationUrl: string }

export type ExplorationEvent =
  | { type: 'start' }
  | { type: 'content'; text: string }
  | { type: 'tool-call'; name: string; arguments: Record<string, unknown> }
  | { type: 'tool-result'; name: string; text: string; imageCount: number; isError: boolean; durationMs: number }
  | { type: 'model-request'; path: '/api/show' | '/api/chat' }
  | { type: 'model-response'; path: '/api/show' | '/api/chat'; inputTokens?: number; outputTokens?: number; durationMs: number; reason?: string }
  | { type: 'end'; outcome: 'completed' | 'cancelled' | 'error'; durationMs: number; error?: string }

type Emit = (event: ExplorationEvent) => void
export type ExplorationOptions = { signal?: AbortSignal; onEvent?: Emit }

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export async function inspectModel(model: string, signal: AbortSignal, emit: Emit) {
  const started = performance.now()
  emit({ type: 'model-request', path: '/api/show' })
  try {
    return await checkExplorationModel(model, signal)
  } finally {
    emit({ type: 'model-response', path: '/api/show', durationMs: performance.now() - started })
  }
}

export async function invokeTool(session: ToolSession, name: string, args: Record<string, unknown>, signal: AbortSignal, emit: Emit) {
  signal.throwIfAborted()
  const started = performance.now()
  emit({ type: 'tool-call', name, arguments: args })
  let text = ''
  let isError = false
  const images: string[] = []
  try {
    const result = await session.callTool(name, args)
    isError = result.isError ?? false
    text = result.content.flatMap((part) => {
      if (part.type === 'image') images.push(part.data)
      return part.type === 'text' ? [part.text] : []
    }).join('\n')
    if (result.structuredContent) text = [text, JSON.stringify(result.structuredContent)].filter(Boolean).join('\n')
  } catch (error) {
    signal.throwIfAborted()
    isError = true
    text = errorMessage(error)
  }
  emit({ type: 'tool-result', name, text, imageCount: images.length, isError, durationMs: performance.now() - started })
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
        model: task.model, messages, tools: session.tools, think: task.thinking, options: { num_ctx: task.contextWindow },
      }, signal)) {
        signal.throwIfAborted()
        if (chunk.error) throw new Error(chunk.error)
        const fragment = chunk.message
        if (fragment?.content) {
          content += fragment.content
          emit({ type: 'content', text: fragment.content })
        }
        thinking += fragment?.thinking ?? ''
        if (fragment?.tool_calls) toolCalls.push(...fragment.tool_calls)
        if (chunk.done) {
          done = true
          emit({ type: 'model-response', path: '/api/chat', durationMs: performance.now() - started,
            inputTokens: chunk.prompt_eval_count, outputTokens: chunk.eval_count, reason: chunk.done_reason })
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

export async function exploreApplication(task: ExplorationTask, signal: AbortSignal, emit: Emit) {
  const started = performance.now()
  emit({ type: 'start' })
  try {
    signal.throwIfAborted()
    const url = applicationUrl(task.applicationUrl)
    if (!task.prompt.trim() || !task.model.trim() || !Number.isSafeInteger(task.contextWindow) || task.contextWindow <= 0) {
      throw new Error('Enter a prompt, a local model, and a valid context window.')
    }
    const vision = await inspectModel(task.model, signal, emit)
    const text = await withBrowserTools(url, vision, signal, (session) =>
      runModel(task, [{ role: 'user', content: task.prompt }], session, signal, emit))
    signal.throwIfAborted()
    emit({ type: 'end', outcome: 'completed', durationMs: performance.now() - started })
    return text
  } catch (error) {
    emit({ type: 'end', outcome: signal.aborted ? 'cancelled' : 'error',
      durationMs: performance.now() - started, error: errorMessage(error) })
    throw error
  }
}
