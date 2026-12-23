import { useEffect, useId, useState } from 'react'
import type { ManualTestCase } from '../runtime/manual-test-cases.ts'
import type { TestDocument } from '../runtime/test-results.ts'
import './test-results.css'

const endpoint = '/api/test-results'

async function requestDocument(options?: RequestInit): Promise<TestDocument> {
  const response = await fetch(endpoint, options)
  if (!response.ok) {
    const error = await response.json().catch(() => undefined) as { message?: string } | undefined
    throw new Error(error?.message ?? 'Request failed.')
  }
  return response.json()
}

function downloadTests({ filename, markdown }: TestDocument) {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function TestCaseRow({ test, revision, onSaved }: {
  test: ManualTestCase
  revision: string
  onSaved: (document: TestDocument) => void
}) {
  const detailsId = useId()
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState<{
    test: ManualTestCase
    preconditions: string
    revision: string
  }>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { id, title, preconditions, steps } = test

  function toggleEdit() {
    setError('')
    setDraft(draft ? undefined : { test, preconditions: preconditions.join('\n'), revision })
  }

  function updateStep(index: number, field: 'action' | 'expectedResult', value: string) {
    setDraft((current) => current && {
      ...current,
      test: {
        ...current.test,
        steps: current.test.steps.map((step, stepIndex) => stepIndex === index ? { ...step, [field]: value } : step),
      },
    })
  }

  async function save() {
    if (!draft || saving) return
    setSaving(true)
    setError('')
    try {
      const updated = await requestDocument({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          originalId: id,
          revision: draft.revision,
          test: { ...draft.test, preconditions: draft.preconditions.split('\n').filter((line) => line.trim()) },
        }),
      })
      onSaved(updated)
      setDraft(undefined)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Request failed.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <article className="test-case">
      <div className="test-case-row" data-expanded={expanded}>
        <button
          type="button"
          className="test-case-toggle"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => setExpanded(!expanded)}
        >
          <span className="test-case-chevron" aria-hidden="true" />
          <span><span className="test-case-id">{id}</span> — {title}</span>
        </button>
      </div>
      <div className="test-case-details" id={detailsId} hidden={!expanded}>
        <div className="test-case-actions">
          <button type="button" aria-pressed={Boolean(draft)} disabled={saving} onClick={toggleEdit}>Edit</button>
        </div>
        {draft ? (
          <fieldset className="test-case-fields" disabled={saving}>
            <div className="test-case-heading-fields">
              <label>ID
                <input value={draft.test.id} onChange={(event) => setDraft({
                  ...draft, test: { ...draft.test, id: event.currentTarget.value },
                })} />
              </label>
              <label>Title
                <input value={draft.test.title} onChange={(event) => setDraft({
                  ...draft, test: { ...draft.test, title: event.currentTarget.value },
                })} />
              </label>
            </div>
            <label>Preconditions
              <textarea
                rows={3}
                placeholder="One precondition per line"
                value={draft.preconditions}
                onChange={(event) => setDraft({ ...draft, preconditions: event.currentTarget.value })}
              />
            </label>
          </fieldset>
        ) : preconditions.length > 0 && (
          <>
            <h2>Preconditions</h2>
            <ul>{preconditions.map((condition, index) => <li key={index}>{condition}</li>)}</ul>
          </>
        )}
        <h2>Steps</h2>
        <table>
          <thead>
            <tr><th scope="col">#</th><th scope="col">Action</th><th scope="col">Expected Result</th></tr>
          </thead>
          <tbody>
            {(draft?.test.steps ?? steps).map(({ action, expectedResult }, index) => (
              <tr key={index}>
                <td>{index + 1}</td>
                <td>{draft ? (
                  <textarea rows={3} aria-label={`Step ${index + 1} action`} value={action} disabled={saving}
                    onChange={(event) => updateStep(index, 'action', event.currentTarget.value)} />
                ) : action}</td>
                <td>{draft ? (
                  <textarea rows={3} aria-label={`Step ${index + 1} expected result`} value={expectedResult} disabled={saving}
                    onChange={(event) => updateStep(index, 'expectedResult', event.currentTarget.value)} />
                ) : expectedResult}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {draft && (
          <>
            {error && <p className="test-results-error" role="alert">Save failed. {error}</p>}
            <div className="test-case-actions">
              <button className="primary" type="button" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
              <button type="button" disabled={saving} onClick={toggleEdit}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </article>
  )
}

export function TestResults() {
  const [document, setDocument] = useState<TestDocument>()
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void requestDocument({ signal: controller.signal }).then(setDocument).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setError(error instanceof Error ? error.message : 'Could not open the test file.')
      }
    })
    return () => controller.abort()
  }, [])

  return (
    <main className="test-results">
      <header className="test-results-header">
        <div>
          <div className="test-results-brand">ollawright</div>
          <h1>{document?.filename ?? 'Test cases'}</h1>
        </div>
        {document && <button type="button" onClick={() => downloadTests(document)}>Download tests</button>}
      </header>
      {document ? (
        <>
          <p className="test-case-count">{document.tests.length} {document.tests.length === 1 ? 'test case' : 'test cases'}</p>
          <section className="test-case-list" aria-label="Test cases">
            {document.tests.map((test, index) => (
              <TestCaseRow key={index} test={test} revision={document.revision} onSaved={setDocument} />
            ))}
          </section>
        </>
      ) : error ? (
        <p className="test-results-error" role="alert">{error}</p>
      ) : (
        <p className="test-case-count" role="status">Loading test cases…</p>
      )}
    </main>
  )
}
