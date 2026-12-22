import type { FastifyInstance } from 'fastify'

export type ThinkingValue = boolean | string
const ollamaOrigin = 'http://127.0.0.1:11434'
export type ModelOptions = {
  thinking: ThinkingValue[]
  thinkingDefault?: ThinkingValue
  contextMaximum?: number
}

type ModelTag = { name?: string; model?: string; remote_host?: string; remote_model?: string }
type ModelDetails = {
  capabilities?: string[]
  remote_host?: string
  remote_model?: string
  model_info?: Record<string, unknown>
  thinking?: { values?: unknown[]; default?: ThinkingValue }
}

function isCloudModel(name: string) {
  const tagStart = name.lastIndexOf(':')
  if (tagStart <= name.lastIndexOf('/')) return false
  const tag = name.slice(tagStart + 1).trim().toLowerCase()
  return tag === 'cloud' || tag.endsWith('-cloud')
}

async function ollamaRequest<T>(path: 'tags' | 'show', options?: RequestInit): Promise<T> {
  // Release the controls if Ollama accepts the connection but does not respond.
  const deadline = AbortSignal.timeout(10_000)
  const signal = options?.signal ? AbortSignal.any([deadline, options.signal]) : deadline
  let response: Response
  try {
    response = await fetch(`${ollamaOrigin}/api/${path}`, {
      ...options,
      redirect: 'error',
      signal,
    })
  } catch (error) {
    options?.signal?.throwIfAborted()
    throw Object.assign(new Error('Local Ollama did not respond.', { cause: error }), { statusCode: 503 })
  }

  if (!response.ok) {
    await response.body?.cancel()
    throw Object.assign(new Error(`Ollama /api/${path} returned HTTP ${response.status}.`), {
      statusCode: path === 'show' && response.status === 404 ? 404 : 502,
    })
  }

  try {
    return await response.json() as T
  } catch (error) {
    options?.signal?.throwIfAborted()
    throw Object.assign(new Error(`Could not read Ollama /api/${path} response.`, { cause: error }), {
      statusCode: signal.aborted ? 503 : 502,
    })
  }
}

async function showLocalModel(model: string, signal?: AbortSignal) {
  const notFound = () => Object.assign(new Error('Local model not found.'), { statusCode: 404 })
  if (isCloudModel(model.trim())) throw notFound()

  const details = await ollamaRequest<ModelDetails>('show', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model }),
    signal,
  })
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    throw Object.assign(new Error('Invalid Ollama model details.'), { statusCode: 502 })
  }
  if (details.remote_host || details.remote_model) throw notFound()
  return details
}

export async function checkExplorationModel(model: string, signal: AbortSignal) {
  const details = await showLocalModel(model, signal)
  if (!details.capabilities?.includes('tools')) throw new Error('The selected model does not report tool calling support.')
  return details.capabilities.includes('vision')
}

export type ToolCall = { function: { name: string; arguments: Record<string, unknown>; index?: number } }
export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; thinking?: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_name: string; content: string; images?: string[] }

type ChatChunk = {
  message?: Partial<Extract<ChatMessage, { role: 'assistant' }>>
  error?: string
  done?: boolean
  done_reason?: string
  prompt_eval_count?: number
  eval_count?: number
}

export async function* streamChat(body: {
  model: string
  messages: ChatMessage[]
  tools: unknown[]
  think?: ThinkingValue
  options: { num_ctx: number }
}, signal: AbortSignal) {
  const response = await fetch(`${ollamaOrigin}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, stream: true }),
    redirect: 'error',
    signal,
  })
  if (!response.ok || !response.body) {
    const result = await response.text()
    throw new Error(`Ollama chat returned HTTP ${response.status}${result ? ` (${result})` : ''}.`)
  }

  let pending = ''
  for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + text).split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) {
      if (line.trim()) yield JSON.parse(line) as ChatChunk
    }
  }
  if (pending.trim()) yield JSON.parse(pending) as ChatChunk
}

export function registerOllamaRoutes(app: FastifyInstance) {
  app.get('/api/ollama/models', async (_request, reply) => {
    const response = await ollamaRequest<{ models: ModelTag[] } | null>('tags')
    if (!Array.isArray(response?.models)) return reply.code(502).send({ message: 'Invalid Ollama model list.' })

    return response.models.flatMap((entry) => {
      const name = entry?.name ?? entry?.model
      return typeof name === 'string' && name && !isCloudModel(name) && !entry.remote_host && !entry.remote_model
        ? [name]
        : []
    })
  })

  app.post<{ Body: { model: string } }>('/api/ollama/model', {
    schema: { body: { type: 'object', required: ['model'], properties: { model: { type: 'string', minLength: 1 } } } },
  }, async (request) => {
    const details = await showLocalModel(request.body.model)

    const architecture = details.model_info?.['general.architecture']
    const maximum = typeof architecture === 'string' ? details.model_info?.[`${architecture}.context_length`] : undefined
    const values = details.thinking?.values
    const thinking = Array.isArray(values)
      ? [...new Set(values.filter((value): value is ThinkingValue => typeof value === 'boolean' || typeof value === 'string'))]
      : []
    const thinkingDefault = details.thinking?.default

    return {
      thinking,
      thinkingDefault: thinkingDefault !== undefined && thinking.includes(thinkingDefault) ? thinkingDefault : undefined,
      contextMaximum: typeof maximum === 'number' && Number.isSafeInteger(maximum) && maximum > 0 ? maximum : undefined,
    } satisfies ModelOptions
  })
}
