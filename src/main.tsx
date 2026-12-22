import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { GenerationStatus, GenerationTimer, useGeneration } from './generation.tsx'
import { ModelSettings } from './model-settings.tsx'
import { TestResults } from './test-results.tsx'
import './styles.css'

const techniques = Object.entries(import.meta.glob<string>('../few-shots/*.md', {
  eager: true,
  import: 'default',
  query: '?raw',
}))
  .map(([path, document]) => ({ file: path.split('/').at(-1)!, title: document.split('\n', 1)[0].slice(2).trim() }))
  .sort((left, right) => left.title.localeCompare(right.title, 'en'))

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
        {techniques.map(({ file, title }) => (
          <label key={file}>
            <input
              type="checkbox"
              name="technique"
              value={file}
              checked={selected.includes(file)}
              onChange={(event) => {
                const checked = event.currentTarget.checked
                setSelected((previous) => checked
                  ? [...previous, file]
                  : previous.filter((name) => name !== file))
              }}
            />
            {title}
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
  const generation = useGeneration()
  return (
    <form className="workspace" onSubmit={(event) => {
      event.preventDefault()
      if (!generation.loaded || generation.pending || generation.active) return
      void generation.submit('/start', new FormData(event.currentTarget))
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
          </div>
          <div className="action-group run-actions">
            <button type="button" disabled>Open tests</button>
            <button type="submit" className="primary" disabled={!generation.loaded || generation.pending || generation.active}>Start</button>
            <button type="button" disabled={generation.pending || generation.job?.status !== 'running'} onClick={() => void generation.submit('/stop')}>Stop</button>
            <GenerationTimer job={generation.job} />
          </div>
        </div>

        <GenerationStatus job={generation.job} error={generation.error} />
      </main>
    </form>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('The application root is missing.')
createRoot(root).render(window.location.pathname === '/tests' ? <TestResults /> : <App />)
