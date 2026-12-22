import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { TestResults } from './test-results.tsx'
import './styles.css'

const techniques = Object.values(import.meta.glob<string>('../few-shots/*.md', {
  eager: true,
  import: 'default',
  query: '?raw',
}))
  .map((document) => document.split('\n', 1)[0].slice(2).trim())
  .sort((left, right) => left.localeCompare(right, 'en'))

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
        {techniques.map((technique) => (
          <label key={technique}>
            <input
              type="checkbox"
              checked={selected.includes(technique)}
              onChange={(event) => {
                const checked = event.currentTarget.checked
                setSelected((previous) => checked
                  ? [...previous, technique]
                  : previous.filter((name) => name !== technique))
              }}
            />
            {technique}
          </label>
        ))}
      </div>
    </details>
  )
}

function RefreshButton({ label }: { label: string }) {
  return <button type="button" className="refresh" aria-label={label} title={label} disabled>↻</button>
}

function App({ results }: { results?: string }) {
  return (
    <div className="workspace">
      <header className="toolbar">
        <h1>ollawright</h1>
        <div className="model-settings">
          <label>Model<select disabled><option>Unavailable</option></select></label>
          <label>Thinking<select disabled><option>Unavailable</option></select></label>
          <label>Context window<select disabled><option>Unavailable</option></select></label>
          <RefreshButton label="Refresh models" />
        </div>
        <span className="connection">Ollama <span>Not connected</span></span>
      </header>

      <main>
        <div className="prompt-editor">
          <label htmlFor="prompt">Prompt</label>
          <textarea id="prompt" placeholder="Describe the tests you want to generate…" spellCheck={false} />
        </div>

        <div className="actions">
          <div className="action-group">
            <TechniquePicker />
            <RefreshButton label="Refresh test design techniques" />
          </div>
          <div className="action-group run-actions">
            <button type="button" disabled>Open tests</button>
            <button type="button" className="primary" disabled>Start</button>
            <button type="button" disabled>Stop</button>
            <span className="timer" role="timer" aria-label="Generation time">00:00</span>
          </div>
        </div>

        {results && (
          <section className="results" aria-labelledby="results-heading">
            <h2 id="results-heading">Results</h2>
            <pre>{results}</pre>
          </section>
        )}
      </main>
    </div>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('The application root is missing.')
createRoot(root).render(window.location.pathname === '/tests' ? <TestResults /> : <App />)
