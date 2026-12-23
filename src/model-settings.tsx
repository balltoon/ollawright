import { useEffect, useState } from 'react'
import type { ModelOptions, ThinkingValue } from '../runtime/ollama.ts'
import { RefreshButton } from './refresh-button.tsx'

type Parameters = { thinking?: ThinkingValue; context?: number }
type Preferences = { model?: string; byModel?: Record<string, Parameters>; last?: Parameters }

const storageKey = 'ollawright:model-settings'
const minimumContext = 32 * 1024
const initialContext = 128 * 1024

function readPreferences(): Preferences {
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? 'null') ?? {}
  } catch (error) {
    console.warn('Could not read saved model settings.', error)
    return {}
  }
}

function contextOptions(maximum: number | undefined) {
  if (maximum === undefined || maximum < minimumContext) return []

  const options: number[] = []
  for (let size = minimumContext; size < maximum; size *= 2) options.push(size)
  options.push(maximum)
  return options
}

function contextLabel(size: number) {
  const tokensPerM = 1024 * 1024
  if (size % tokensPerM === 0) return `${size / tokensPerM}M`
  if (size % 1024 === 0) return `${size / 1024}K`
  return `${size.toLocaleString('en-US')} tokens`
}

async function getJson<T>(url: string, options: RequestInit): Promise<T> {
  const response = await fetch(url, options)
  if (!response.ok) throw Object.assign(new Error(`Request failed with HTTP ${response.status}.`), { status: response.status })
  return response.json() as Promise<T>
}

function ModelParameters({ model, preferred, onChange, onConnectionLost }: {
  model: string
  preferred: Parameters
  onChange: (parameters: Parameters) => void
  onConnectionLost: (status: 'offline') => void
}) {
  const [options, setOptions] = useState<ModelOptions | 'error'>()

  useEffect(() => {
    if (!model) return
    const request = new AbortController()

    getJson<ModelOptions>('/api/ollama/model', {
      signal: request.signal,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    }).then((details) => {
      if (!request.signal.aborted) setOptions(details)
    }).catch((error: { status?: number }) => {
      if (request.signal.aborted) return
      if (error.status === 503) onConnectionLost('offline')
      else setOptions('error')
    })

    return () => request.abort()
  }, [model, onConnectionLost])

  const details = options === 'error' ? undefined : options
  const thinking = details?.thinking ?? []
  const context = contextOptions(details?.contextMaximum)
  const thinkingValue = preferred.thinking !== undefined && thinking.includes(preferred.thinking)
    ? preferred.thinking
    : details?.thinkingDefault ?? (thinking.length === 1 ? thinking[0] : undefined)
  const contextValue = preferred.context !== undefined && context.includes(preferred.context)
    ? preferred.context
    : context.includes(initialContext) ? initialContext : context.at(-1)
  const unavailable = !model ? 'Select a model' : options === 'error' ? 'Settings unavailable' : 'Loading…'
  const thinkingPlaceholder = thinking.length ? 'Select a mode' : 'No thinking metadata'

  return (
    <>
      <label>
        Thinking
        <select
          name="thinking"
          disabled={thinking.length === 0}
          value={JSON.stringify(thinkingValue) ?? ''}
          onChange={(event) => onChange({ thinking: JSON.parse(event.currentTarget.value) as ThinkingValue })}
        >
          {thinkingValue === undefined && (
            <option value="" disabled>{details ? thinkingPlaceholder : unavailable}</option>
          )}
          {thinking.map((value) => <option key={JSON.stringify(value)} value={JSON.stringify(value)}>{String(value)}</option>)}
        </select>
      </label>
      <label>
        Context window
        <select
          name="contextWindow"
          disabled={context.length === 0}
          value={contextValue ?? ''}
          onChange={(event) => onChange({ context: Number(event.currentTarget.value) })}
        >
          {context.length === 0 && <option value="">{details ? 'No supported window' : unavailable}</option>}
          {context.map((size) => <option key={size} value={size}>{contextLabel(size)}</option>)}
        </select>
      </label>
    </>
  )
}

export function ModelSettings() {
  const [preferences, setPreferences] = useState(readPreferences)
  const [models, setModels] = useState<string[] | 'offline' | 'error'>()
  const [refresh, setRefresh] = useState(0)
  const [refreshing, setRefreshing] = useState(true)
  const [storageError, setStorageError] = useState(false)

  useEffect(() => {
    const request = new AbortController()
    getJson<string[]>('/api/ollama/models', { signal: request.signal }).then((available) => {
      if (request.signal.aborted) return
      setModels(available)
      if (available.length === 1) {
        setPreferences((previous) => previous.model === available[0] ? previous : { ...previous, model: available[0] })
      }
    }).catch((error: { status?: number }) => {
      if (!request.signal.aborted) setModels(error.status && error.status !== 503 ? 'error' : 'offline')
    }).finally(() => {
      if (!request.signal.aborted) setRefreshing(false)
    })

    return () => request.abort()
  }, [refresh])

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(preferences))
      setStorageError(false)
    } catch (error) {
      console.warn('Could not save model settings.', error)
      setStorageError(true)
    }
  }, [preferences])

  const available = Array.isArray(models) ? models : []
  const model = preferences.model && available.includes(preferences.model) ? preferences.model : ''
  const connected = Array.isArray(models)
  const status = models === undefined ? 'Checking…' : connected ? 'Connected' : models === 'error' ? 'List unavailable' : 'Not connected'
  const modelPlaceholder = connected ? available.length ? 'Select a model' : 'No local models' : models === undefined ? 'Loading…' : 'Unavailable'

  return (
    <>
      <div className="model-settings">
        <label>
          Model
          <select
            name="model"
            disabled={available.length === 0}
            value={model}
            onChange={(event) => setPreferences({ ...preferences, model: event.currentTarget.value })}
          >
            {!model && <option value="" disabled>{modelPlaceholder}</option>}
            {available.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <ModelParameters
          key={model}
          model={model}
          preferred={{ ...preferences.last, ...preferences.byModel?.[model] }}
          onConnectionLost={setModels}
          onChange={(change) => setPreferences((previous) => ({
            ...previous,
            last: { ...previous.last, ...change },
            byModel: { ...previous.byModel, [model]: { ...previous.byModel?.[model], ...change } },
          }))}
        />
        <RefreshButton label="Refresh models" refreshing={refreshing} onRefresh={() => {
          setRefreshing(true)
          setRefresh((previous) => previous + 1)
        }} />
      </div>
      <span className="connection" role="status">
        Ollama <span data-connected={connected}>{status}</span>
        {storageError && <small>Model settings could not be saved.</small>}
      </span>
    </>
  )
}
