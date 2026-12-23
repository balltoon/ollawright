import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { parseTestCases } from '../runtime/manual-test-cases.ts'
import type { TestDocument } from '../runtime/test-results.ts'
import type { TestDesignTechnique } from '../runtime/generation.ts'
import { requestJson } from './live-document.ts'
import { ModelSettings } from './model-settings.tsx'
import { TestResults } from './test-results.tsx'
import { GenerationLog, GenerationStatus, GenerationTimer, useGeneration } from './generation.tsx'
import './styles.css'

function TechniquePicker() {
  const picker = useRef<HTMLDetailsElement>(null)
  const [techniques, setTechniques] = useState<TestDesignTechnique[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [refreshing, setRefreshing] = useState(true)
  const [error, setError] = useState('')

  const refresh = useCallback(async (signal?: AbortSignal) => {
    setRefreshing(true)
    try {
      const list = await requestJson<TestDesignTechnique[]>('/api/techniques', { signal })
      if (signal?.aborted) return
      const filenames = new Set(list.map(({ filename }) => filename))
      setSelected((previous) => previous.filter((filename) => filenames.has(filename)))
      setTechniques(list)
      setError('')
    } catch (cause) {
      if (!signal?.aborted) setError(cause instanceof Error ? cause.message : 'Could not load the test design techniques.')
    } finally {
      if (!signal?.aborted) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [refresh])

  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const details = picker.current
      if (details?.open && !details.contains(event.target as Node)) details.open = false
    }

    window.addEventListener('pointerdown', dismissOutside)
    return () => window.removeEventListener('pointerdown', dismissOutside)
  }, [])

  return (
    <>
      <details
        ref={picker}
        className="technique-picker"
        onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !event.currentTarget.open) return
          event.currentTarget.open = false
          event.currentTarget.querySelector('summary')?.focus()
        }}
      >
        <summary>
          Test design techniques
          {selected.length > 0 && <span className="selection-count">{selected.length} selected</span>}
        </summary>
        <div className="technique-options" role="group" aria-label="Test design techniques">
          {error && <p className="test-results-error" role="alert">{error}</p>}
          {techniques.map(({ filename, name }) => (
            <label key={filename}>
              <input
                type="checkbox"
                name="technique"
                value={filename}
                checked={selected.includes(filename)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked
                  setSelected((previous) => checked
                    ? [...previous, filename]
                    : previous.filter((item) => item !== filename))
                }}
              />
              {name}
            </label>
          ))}
        </div>
      </details>
      <button type="button" className="refresh" aria-label="Refresh test design techniques"
        title="Refresh test design techniques" disabled={refreshing} onClick={() => void refresh()}>↻</button>
    </>
  )
}

function openTestTab(documentUrl: string) {
  const id = documentUrl.slice(documentUrl.lastIndexOf('/') + 1)
  const tab = window.open(`/tests?open=${encodeURIComponent(id)}`, '_blank')
  if (tab) tab.opener = null
  return Boolean(tab)
}

function App() {
  const { job, active, pending, loaded, error, submit } = useGeneration()
  const fileInput = useRef<HTMLInputElement>(null)
  const [readingFile, setReadingFile] = useState(false)
  const [fileError, setFileError] = useState('')
  const [selectedImport, setSelectedImport] = useState<string>()

  function handleOpenTests() {
    if (!selectedImport) {
      fileInput.current?.click()
      return
    }
    if (openTestTab(selectedImport)) setSelectedImport(undefined)
  }

  async function importTests(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.item(0)
    input.value = ''
    if (!file) return

    setFileError('')
    setReadingFile(true)
    try {
      if (!/\.md$/i.test(file.name)) throw new Error('Unsupported file extension.')
      const markdown = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())
      const document: TestDocument = {
        filename: file.name, markdown, tests: parseTestCases(markdown).map(({ test }) => test),
        revision: '0', active: false,
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(document)], { type: 'application/json' }))
      setSelectedImport(url)
    } catch {
      setFileError('Unable to open file. Invalid or unreadable test case file.')
    } finally {
      setReadingFile(false)
    }
  }

  return (
    <form className="workspace" onSubmit={(event) => {
      event.preventDefault()
      if (loaded && !pending && !active) void submit('/start', new FormData(event.currentTarget))
    }}>
      <header className="toolbar">
        <h1>ollawright</h1>
        <ModelSettings />
      </header>

      <main>
        <div className="prompt-editor">
          <label htmlFor="prompt">Prompt</label>
          <textarea id="prompt" name="prompt" placeholder="Describe the tests you want to generate…" spellCheck={false} required />
        </div>

        <div className="actions">
          <div className="action-group">
            <TechniquePicker />
            <input className="application-url" name="applicationUrl" aria-label="Application URL"
              placeholder="URL (optional)" spellCheck={false} autoComplete="off" />
          </div>
          <div className="action-group run-actions">
            <input ref={fileInput} type="file" accept=".md" hidden onChange={importTests} />
            <button type="button" disabled={readingFile} onClick={handleOpenTests}>
              {selectedImport ? 'Open selected tests' : 'Open tests'}
            </button>
            {job && <a className="control-link" href={`/tests?run=${job.id}`} target="_blank" rel="noopener">Open tests for this run</a>}
            {job && <a className="control-link" href={`/log?run=${job.id}`} target="_blank" rel="noopener">Open log</a>}
            <button
              type={active ? 'button' : 'submit'}
              className="primary generation-toggle"
              disabled={!loaded || pending || job?.status === 'stopping'}
              onClick={active ? () => void submit('/stop') : undefined}
            >
              {active ? 'Stop' : 'Start'}
            </button>
            <GenerationTimer job={job} />
          </div>
        </div>

        {fileError && <p className="test-results-error" role="alert">{fileError}</p>}
        <GenerationStatus job={job} error={error} />
      </main>
    </form>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('The application root is missing.')
const page = window.location.pathname
createRoot(root).render(page === '/tests' ? <TestResults /> : page === '/log' ? <GenerationLog /> : <App />)
