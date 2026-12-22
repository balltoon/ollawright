import { useState } from 'react'
import { sampleTests } from './sample-tests.ts'
import type { TestCase } from './sample-tests.ts'
import './test-results.css'

const allIds = sampleTests.map(({ id }) => id)
const formats = ['Markdown (.md)', 'CSV (.csv)']

function DownloadControls() {
  const [format, setFormat] = useState<string>()

  return (
    <div className="test-downloads">
      <button type="button" popoverTarget="test-download-formats">
        Download tests <span className="test-download-caret" aria-hidden="true" />
      </button>
      <div id="test-download-formats" className="test-download-formats" popover="auto" role="group" aria-label="Download format">
        {formats.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={format === option}
            popoverTarget="test-download-formats"
            popoverTargetAction="hide"
            onClick={() => setFormat(option)}
          >
            {option}
          </button>
        ))}
      </div>
      <button type="button" disabled>Download autotests</button>
    </div>
  )
}

function TestCaseRow({ test, selected, onSelect }: {
  test: TestCase
  selected: boolean
  onSelect: (selected: boolean) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const { id, title, preconditions, steps, status } = test

  return (
    <article className="test-case" data-selected={selected}>
      <div className="test-case-row" data-expanded={expanded}>
        <input
          className="test-check"
          type="checkbox"
          aria-label={`Select ${id}`}
          checked={selected}
          onChange={(event) => onSelect(event.currentTarget.checked)}
        />
        <button
          type="button"
          className="test-case-toggle"
          aria-expanded={expanded}
          aria-controls={`${id}-details`}
          onClick={() => setExpanded(!expanded)}
        >
          <span className="test-case-chevron" aria-hidden="true" />
          <span><span className="test-case-id">{id}</span> — {title}</span>
        </button>
        <span className="test-case-status" data-status={status}>{status}</span>
      </div>
      <div className="test-case-details" id={`${id}-details`} hidden={!expanded}>
        {preconditions?.length ? (
          <>
            <h2>Preconditions:</h2>
            <ul>{preconditions.map((condition) => <li key={condition}>{condition}</li>)}</ul>
          </>
        ) : null}
        <h2>Steps:</h2>
        <table>
          <thead>
            <tr><th scope="col">#</th><th scope="col">Action</th><th scope="col">Expected Result</th></tr>
          </thead>
          <tbody>
            {steps.map(([action, expectedResult], index) => (
              <tr key={index}><td>{index + 1}</td><td>{action}</td><td>{expectedResult}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  )
}

export function TestResults() {
  const [selected, setSelected] = useState(allIds)
  const allSelected = selected.length === allIds.length

  return (
    <main className="test-results">
      <header className="test-results-header">
        <div>
          <div className="test-results-brand">ollawright</div>
          <h1>0001_tests.md</h1>
        </div>
        <DownloadControls />
      </header>

      <section className="test-results-controls" aria-label="Run controls">
        <div className="test-selection">
          <label>
            <input
              className="test-check"
              type="checkbox"
              checked={allSelected}
              ref={(input) => { if (input) input.indeterminate = !allSelected && selected.length > 0 }}
              onChange={(event) => setSelected(event.currentTarget.checked ? allIds : [])}
            />
            Select all
          </label>
          <span className="test-selection-count" aria-live="polite">{selected.length} of {allIds.length} selected</span>
        </div>
        <div className="test-run-controls">
          <select aria-label="Browser mode" defaultValue="Headless">
            <option>Headless</option>
            <option>Headed</option>
          </select>
          <button className="primary" type="button" disabled>Run ({selected.length})</button>
          <button type="button" disabled>Stop</button>
          <span className="timer" role="timer" aria-label="Run time">00:00</span>
          <button className="test-log" type="button" disabled>Open log</button>
        </div>
      </section>

      <section className="test-case-list" aria-label="Test cases">
        {sampleTests.map((test) => (
          <TestCaseRow
            key={test.id}
            test={test}
            selected={selected.includes(test.id)}
            onSelect={(checked) => setSelected((previous) => checked
              ? [...previous, test.id]
              : previous.filter((id) => id !== test.id))}
          />
        ))}
      </section>
    </main>
  )
}
