import { useEffect, useState } from 'react'
import type { GenerationJob } from '../runtime/generation.ts'
import { requestJson, useLiveDocument } from './live-document.ts'

function isActive(job: GenerationJob | null) {
  return job?.status === 'running' || job?.status === 'stopping'
}

function requestJob(path = '', options?: RequestInit) {
  return requestJson<GenerationJob | null>(`/api/generation${path}`, options)
}

export function useGeneration() {
  const [job, setJob] = useState<GenerationJob | null>(null)
  const [pending, setPending] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [statusError, setStatusError] = useState('')

  useEffect(() => {
    if (pending) return
    const controller = new AbortController()
    let poll: number | undefined
    let running = false

    async function refresh() {
      try {
        const current = await requestJob('', { signal: controller.signal })
        if (controller.signal.aborted) return
        setJob(current)
        setStatusError('')
        running = isActive(current)
      } catch {
        if (!controller.signal.aborted) setStatusError('Could not read the generation status.')
      } finally {
        if (!controller.signal.aborted) {
          setLoaded(true)
          if (running) poll = window.setTimeout(refresh, 1000)
        }
      }
    }

    void refresh()
    return () => {
      controller.abort()
      window.clearTimeout(poll)
    }
  }, [pending])

  async function submit(path: '/start' | '/stop', form?: FormData) {
    setError('')
    setPending(true)
    try {
      const encodedThinking = form?.get('thinking')
      const body = form ? {
        prompt: form.get('prompt'), model: form.get('model'), contextWindow: Number(form.get('contextWindow')),
        thinking: encodedThinking ? JSON.parse(String(encodedThinking)) : undefined, techniques: form.getAll('technique'),
        applicationUrl: form.get('applicationUrl'),
      } : { id: job?.id }
      if ('model' in body && (!body.model || !body.contextWindow)) throw new Error('Select a model and an available context window.')
      setJob(await requestJob(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The generation request failed.')
    } finally {
      setPending(false)
    }
  }

  return { job, pending, loaded, error: error || statusError, active: isActive(job), submit }
}

export function GenerationTimer({ job }: { job: GenerationJob | null }) {
  const [now, setNow] = useState(Date.now)
  const running = isActive(job)
  useEffect(() => {
    if (!running) return
    const update = () => setNow(Date.now())
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [running])

  const elapsed = job ? Math.max(0, Math.floor(((job.finishedAt ?? now) - job.startedAt) / 1000)) : 0
  const minutes = Math.floor(elapsed / 60).toString().padStart(2, '0')
  const seconds = (elapsed % 60).toString().padStart(2, '0')
  return <span className="timer" role="timer" aria-label="Generation time">{minutes}:{seconds}</span>
}

export function GenerationStatus({ job, error }: { job: GenerationJob | null; error: string }) {
  const statuses = {
    running: 'Generating…', stopping: 'Stopping…', completed: 'Generation completed.',
    cancelled: 'Generation stopped.', error: 'Generation failed.', empty: 'Generation ended without results.',
  }
  if (!job && !error) return null
  return (
    <div className="generation-status">
      {error && <p className="test-results-error" role="alert">{error}</p>}
      {job && (
        <p role="status">
          {statuses[job.status]} {job.count} {job.count === 1 ? 'test case' : 'test cases'} saved.
          {job.finishedAt && ` Duration: ${((job.finishedAt - job.startedAt) / 1000).toFixed(1)} s.`}
          {job.reason && (job.status === 'error' || job.status === 'empty') && ` ${job.reason}`}
        </p>
      )}
    </div>
  )
}

export function GenerationLog() {
  const run = new URLSearchParams(window.location.search).get('run') ?? ''
  const { document, error } = useLiveDocument<{ filename: string; text: string; active: boolean }>(
    `/api/generation/log/${encodeURIComponent(run)}`,
  )
  return (
    <main className="test-results">
      <header className="test-results-header">
        <div>
          <div className="test-results-brand">ollawright</div>
          <h1>{document?.filename ?? 'Generation log'}</h1>
        </div>
      </header>
      {error && <p className="test-results-error" role="alert">{error}</p>}
      {document ? (
        <>
          {document.active && <p className="test-case-count" role="status">Updating during generation…</p>}
          <pre className="generation-log">{document.text}</pre>
        </>
      ) : !error && <p role="status">Loading log…</p>}
    </main>
  )
}
