import { applicationUrl, withBrowserTools } from './browser-mcp.ts'
import { checkExplorationModel, streamChat } from './ollama.ts'
import type { ChatMessage, ThinkingValue, ToolCall } from './ollama.ts'

export type ExplorationTask = {
  applicationUrl: string
  prompt: string
  model: string
  thinking?: ThinkingValue
  contextWindow: number
}

export type ExplorationEvent =
  | { type: 'start' }
  | { type: 'content'; text: string }
  | { type: 'tool-call'; name: string; arguments: Record<string, unknown> }
  | { type: 'tool-result'; name: string; text: string; imageCount: number; isError: boolean; durationMs: number }
  | { type: 'model-request'; path: '/api/show' | '/api/chat' }
  | { type: 'model-response'; path: '/api/show' | '/api/chat'; inputTokens?: number; outputTokens?: number; durationMs: number; reason?: string }
  | { type: 'end'; outcome: 'completed' | 'cancelled' | 'error'; durationMs: number; error?: string }

export type ExplorationOptions = {
  signal?: AbortSignal
  onEvent?: (event: ExplorationEvent) => void
  generation?: {
    instruction: string
    techniques: { name: string; text: string }[]
    saveTestCase: (args: Record<string, unknown>) => string
  }
}

const saveTool = {
  type: 'function',
  function: {
    name: 'save_test_case',
    description: 'Save a complete manual test case and its corresponding Playwright TypeScript test.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string' }, markdown: { type: 'string' }, code: { type: 'string' } },
      required: ['id', 'markdown', 'code'],
      additionalProperties: false,
    },
  },
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export async function exploreApplication(task: ExplorationTask, signal: AbortSignal, emit: NonNullable<ExplorationOptions['onEvent']>,
  generation?: ExplorationOptions['generation']) {
  const started = performance.now()
  emit({ type: 'start' })
  try {
    signal.throwIfAborted()
    const url = applicationUrl(task.applicationUrl)
    if (!task.prompt.trim() || !task.model.trim() || !Number.isSafeInteger(task.contextWindow) || task.contextWindow <= 0) {
      throw new Error('Enter a prompt, a local model, and a valid context window.')
    }
    const preflightStarted = performance.now()
    emit({ type: 'model-request', path: '/api/show' })
    const vision = await checkExplorationModel(task.model, signal).finally(() => {
      emit({ type: 'model-response', path: '/api/show', durationMs: performance.now() - preflightStarted })
    })
    const text = await withBrowserTools(url, vision, signal, async ({ tools, callTool }) => {
      const messages: ChatMessage[] = []
      if (generation) {
        messages.push({ role: 'system', content: generation.instruction })
        for (const technique of generation.techniques) {
          messages.push({ role: 'user', content: `Test design technique (${technique.name}):\n\n${technique.text}` })
        }
      }
      messages.push({ role: 'user', content: task.prompt })
      const availableTools = generation ? [...tools, saveTool] : tools

      while (true) {
        signal.throwIfAborted()
        const replyStarted = performance.now()
        let content = ''
        let thinking = ''
        const toolCalls: ToolCall[] = []
        let done = false

        let metrics: { inputTokens?: number; outputTokens?: number; reason?: string } = {}
        emit({ type: 'model-request', path: '/api/chat' })
        try {
          for await (const chunk of streamChat({
            model: task.model, messages, tools: availableTools, think: task.thinking, options: { num_ctx: task.contextWindow },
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
              metrics = { inputTokens: chunk.prompt_eval_count, outputTokens: chunk.eval_count, reason: chunk.done_reason }
              break
            }
          }
        } finally {
          emit({ type: 'model-response', path: '/api/chat', durationMs: performance.now() - replyStarted, ...metrics })
        }

        if (!done) throw new Error('Ollama ended the response without a completion frame.')
        signal.throwIfAborted()
        if (!toolCalls.length) return content
        messages.push({ role: 'assistant', content, thinking: thinking || undefined, tool_calls: toolCalls })

        let saveAttempted = false
        for (const { function: { name, arguments: args } } of toolCalls) {
          signal.throwIfAborted()
          const toolStarted = performance.now()
          emit({ type: 'tool-call', name, arguments: args })
          let text = ''
          let isError = false
          const images: string[] = []
          try {
            if (generation && name === saveTool.function.name) {
              if (saveAttempted) throw new Error('Wait for the previous save result before submitting another pair.')
              saveAttempted = true
              text = generation.saveTestCase(args)
            } else {
              const result = await callTool(name, args)
              isError = result.isError ?? false
              text = result.content.flatMap((part) => {
                if (part.type === 'image') images.push(part.data)
                return part.type === 'text' ? [part.text] : []
              }).join('\n')
              if (result.structuredContent) text = [text, JSON.stringify(result.structuredContent)].filter(Boolean).join('\n')
            }
          } catch (error) {
            signal.throwIfAborted()
            isError = true
            text = errorMessage(error)
          }
          signal.throwIfAborted()
          emit({ type: 'tool-result', name, text, imageCount: images.length, isError, durationMs: performance.now() - toolStarted })
          messages.push({ role: 'tool', tool_name: name, content: text, images: images.length ? images : undefined })
        }
      }
    })
    signal.throwIfAborted()
    emit({ type: 'end', outcome: 'completed', durationMs: performance.now() - started })
    return text
  } catch (error) {
    emit({ type: 'end', outcome: signal.aborted ? 'cancelled' : 'error',
      durationMs: performance.now() - started, error: errorMessage(error) })
    throw error
  }
}
