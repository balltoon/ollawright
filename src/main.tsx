import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ModelSettings } from './model-settings.tsx'
import { TestResults } from './test-results.tsx'
import { GenerationLog, GenerationStatus, GenerationTimer, useGeneration } from './generation.tsx'
import { requestJson } from './live-document.ts'
import './styles.css'

const techniques = Object.entries(import.meta.glob<string>('../few-shots/*.md', {
  eager: true,
  import: 'default',
  query: '?raw',
}))
  .map(([path, document]) => ({ filename: path.split('/').at(-1)!, name: document.split('\n', 1)[0].slice(2).trim() }))
  .sort((left, right) => left.name.localeCompare(right.name, 'en'))

function TechniquePicker() {
  const picker = useRef<HTMLDetailsElement>(null)
  const [selected, setSelected] = useState<string[]>([])

  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const details = picker.current
      if (details?.open && !details.contains(event.target as Node)) details.open = false
    }

    window.addEventListener('pointerdown', dismissOutside)
    return () => window.removeEventListener('pointerdown', dismissOutside)
  }, [])

  return (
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
  )
}

function RefreshButton({ label }: { label: string }) {
  return <button type="button" className="refresh" aria-label={label} title={label} disabled>↻</button>
}

function App() {
  const { job, active, pending, loaded, error, submit } = useGeneration()
  const [choosing, setChoosing] = useState(false)
  const [fileError, setFileError] = useState('')

  async function openTests() {
    setFileError('')
    // Reserve a tab during the click so a long file selection does not trigger popup blocking.
    const tab = window.open('', '_blank')
    if (!tab) {
      setFileError('Allow pop-ups for ollawright to open tests in a new tab.')
      return
    }
    tab.opener = null
    setChoosing(true)
    try {
      const { file } = await requestJson<{ file: string | null }>('/api/test-results/choose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (file === null) tab.close()
      else tab.location.replace(`/tests?${new URLSearchParams({ file })}`)
    } catch (error) {
      tab.close()
      setFileError(error instanceof Error ? error.message : 'Unable to read the selected file.')
    } finally {
      setChoosing(false)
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
            <RefreshButton label="Refresh test design techniques" />
            <input className="application-url" name="applicationUrl" aria-label="Application URL"
              placeholder="URL (optional)" spellCheck={false} autoComplete="off" />
          </div>
          <div className="action-group run-actions">
            <button type="button" disabled={choosing} onClick={openTests}>Open tests</button>
            {job && <a className="control-link" href={`/tests?run=${job.id}`} target="_blank" rel="noopener">Open tests for this run</a>}
            {job && <a className="control-link" href={`/log?run=${job.id}`} target="_blank" rel="noopener">Open log</a>}
            <button type="submit" className="primary" disabled={!loaded || pending || active}>Start</button>
            <button type="button" disabled={pending || job?.status !== 'running'} onClick={() => void submit('/stop')}>Stop</button>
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
