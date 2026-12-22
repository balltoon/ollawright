import type { FastifyInstance } from 'fastify'

export type ThinkingValue = boolean | string
export type ModelOptions = {
  thinking: ThinkingValue[]
  thinkingDefault?: ThinkingValue
  contextMaximum?: number
}

type ModelTag = { name?: string; model?: string; remote_host?: string; remote_model?: string }
type ModelDetails = {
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
  const signal = AbortSignal.timeout(10_000)
  let response: Response
  try {
    response = await fetch(`http://127.0.0.1:11434/api/${path}`, {
      ...options,
      redirect: 'error',
      signal,
    })
  } catch (error) {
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
    throw Object.assign(new Error(`Could not read Ollama /api/${path} response.`, { cause: error }), {
      statusCode: signal.aborted ? 503 : 502,
    })
  }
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
  }, async (request, reply) => {
    const { model } = request.body
    if (isCloudModel(model.trim())) return reply.code(404).send({ message: 'Local model not found.' })

    const details = await ollamaRequest<ModelDetails>('show', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    })
    if (!details || typeof details !== 'object' || Array.isArray(details)) {
      return reply.code(502).send({ message: 'Invalid Ollama model details.' })
    }
    if (details.remote_host || details.remote_model) return reply.code(404).send({ message: 'Local model not found.' })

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
