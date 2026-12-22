import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import { createRunFiles } from '../runtime/generation-files.ts'
import { promptApplicationUrl } from '../runtime/generation-input.ts'
import { serveInterface } from '../runtime/server.ts'

const manual = '### TC-001 — Open the workspace\n\n**Steps:**\n\n| # | Action | Expected Result |\n|---|--------|-----------------|\n| 1 | Open the workspace. | The prompt editor appears. |'
const code = 'import { test, expect } from "@playwright/test"\n// Unexecuted fixture.\n'

function chat(toolCalls: { id: string; markdown: string; code: string }[] = [], content = '') {
  return new Response(JSON.stringify({ message: { content, tool_calls: toolCalls.map((args) => ({
    function: { name: 'save_test_case', arguments: args },
  })) }, done: true, prompt_eval_count: 12, eval_count: 4 }) + '\n')
}

test('finds one authorized origin in a free-form prompt', () => {
  assert.equal(promptApplicationUrl('Открой 127.0.0.1:8080/test.'), 'http://127.0.0.1:8080/test')
  assert.equal(promptApplicationUrl('Open (https://example.test/) and https://example.test/path.'), 'https://example.test/')
  assert.equal(promptApplicationUrl('Open localhost:8080. Login: admin@example.test'), 'http://localhost:8080/')
  assert.equal(promptApplicationUrl('Open [::1]:8080.'), 'http://[::1]:8080/')
  assert.throws(() => promptApplicationUrl('Test the home page. Login: admin@example.test'), /unambiguous/)
  assert.throws(() => promptApplicationUrl('Go to example.test and https://other.test.'), /unambiguous/)
  assert.throws(() => promptApplicationUrl('Use http://name:secret@example.test/'), /invalid/)
})

test('streams paired saves through the workspace, keeps them after Stop, and reattaches after reload', async (t) => {
  const results = await mkdtemp(join(tmpdir(), 'ollawright-generation-test-'))
  t.after(() => rm(results, { recursive: true, force: true }))
  const app = await serveInterface('127.0.0.1', 0, results)
  t.after(() => app.close())
  const origin = app.listeningOrigin
  const prompt = `Open ${origin}.\nLogin: demo\nPassword: a-credential\nGenerate the requested tests.`
  const waiting = Promise.withResolvers<void>()
  let requestCount = 0
  let interrupted = false
  const originalFetch = globalThis.fetch

  t.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    const url = new URL(input)
    if (url.origin !== 'http://127.0.0.1:11434') return originalFetch(input, options)
    if (url.pathname === '/api/tags') return Response.json({ models: [{ name: 'local-test' }] })
    if (url.pathname === '/api/show') return Response.json({ capabilities: ['tools'],
      thinking: { values: [false, 'false'], default: 'false' },
      model_info: { 'general.architecture': 'test', 'test.context_length': 32768 } })
    assert.equal(url.pathname, '/api/chat')
    const request = JSON.parse(String(options.body))
    assert.equal(request.model, 'local-test')
    assert.equal(request.think, 'false')
    assert.equal(request.options.num_ctx, 32768)
    assert.ok(request.stream)
    assert.ok(request.tools.some((tool: { function: { name: string } }) => tool.function.name === 'save_test_case'))
    assert.ok(request.tools.some((tool: { function: { name: string } }) => tool.function.name === 'browser_navigate'))
    if (++requestCount === 1) {
      const instructions = await readFile(new URL('../prompts/test-generation.md', import.meta.url), 'utf8')
      const technique = await readFile(new URL('../few-shots/boundary-value-analysis.md', import.meta.url), 'utf8')
      assert.deepEqual(request.messages, [
        { role: 'system', content: instructions },
        { role: 'user', content: `Test design technique (boundary-value-analysis.md):\n\n${technique}` },
        { role: 'user', content: prompt },
      ])
      return chat([{ id: 'TC-001', markdown: manual, code }, { id: 'TC-002', markdown: manual.replace('TC-001', 'TC-002'), code }], 'Unrelated narration.')
    }
    if (requestCount === 2) {
      assert.match(request.messages.at(-2).content, /Saved test pair TC-001/)
      assert.match(request.messages.at(-1).content, /Wait for the previous save result/)
      assert.equal(await readFile(join(results, '0001_tests.md'), 'utf8'), `${manual}\n`)
      return chat([{ id: 'TC-001', markdown: manual, code }])
    }
    if (requestCount === 3) {
      assert.match(request.messages.at(-1).content, /already been saved/)
      return chat([{ id: 'TC-002', markdown: manual, code }])
    }
    assert.match(request.messages.at(-1).content, /heading matches/)
    assert.ok(options.signal)
    const aborted = once(options.signal, 'abort')
    waiting.resolve()
    await aborted
    interrupted = true
    options.signal.throwIfAborted()
    throw new Error('Expected cancellation.')
  })

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  await page.goto(origin)
  await expect(page.getByRole('combobox', { name: 'Context window' })).toHaveValue('32768')
  await page.getByRole('textbox', { name: 'Prompt' }).fill(prompt)
  await page.getByText('Test design techniques', { exact: true }).click()
  await page.getByRole('checkbox', { name: 'Boundary Value Analysis' }).check()
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await Promise.race([waiting.promise, expect.poll(() => requestCount).toBeGreaterThan(3)])
  await expect(page.getByText('Generating… 1 pair saved.')).toBeVisible()
  const conflict = await page.request.post(`${origin}/api/generation/start`, {
    data: { prompt, model: 'local-test', contextWindow: 32768, techniques: [] },
  })
  assert.equal(conflict.status(), 409)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Stop' })).toBeEnabled()
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByText(/Generation stopped\. 1 pair saved/)).toBeVisible()
  assert.ok(interrupted)
  assert.equal(await readFile(join(results, '0001_tests.md'), 'utf8'), `${manual}\n`)
  assert.equal(await readFile(join(results, '0001_autotests/tests/TC-001.spec.ts'), 'utf8'), code)
  assert.deepEqual(await readdir(join(results, '0001_autotests/tests')), ['TC-001.spec.ts'])
  const log = await readFile(join(results, '0001_log.txt'), 'utf8')
  assert.match(log, /boundary-value-analysis\.md/)
  assert.match(log, /Saved test pair TC-001/)
  assert.match(log, /Input tokens: 12/)
  assert.match(log, /Generation cancelled\. Saved pairs: 1/)
  assert.match(log, /Password: \[redacted\]/)
  assert.doesNotMatch(log, /a-credential|Unexecuted fixture|Unrelated narration/)
  assert.equal((await page.goto(`${origin}/tests`))?.status(), 200)
  await expect(page.getByRole('button', { name: 'Run (10)' })).toBeDisabled()
})

test('rolls back a new spec when the Markdown replacement fails', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ollawright-save-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const files = createRunFiles(directory)
  files.prepare()
  files.save({ id: 'TC-001', markdown: manual, code })

  const rename = fs.renameSync
  const mocked = t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (to === join(directory, '0001_tests.md')) throw new Error('Injected Markdown write failure.')
    rename(from, to)
  })
  syncBuiltinESMExports()
  try {
    assert.throws(() => files.save({ id: 'TC-002', markdown: manual.replace('TC-001', 'TC-002'), code }), /Injected Markdown write failure/)
    assert.equal(await readFile(join(directory, '0001_tests.md'), 'utf8'), `${manual}\n`)
    assert.deepEqual(await readdir(join(directory, '0001_autotests/tests')), ['TC-001.spec.ts'])
    assert.ok((await readdir(directory)).every((path) => !path.endsWith('.tmp')))
  } finally {
    mocked.mock.restore()
    syncBuiltinESMExports()
  }
})

test('reports a zero-pair run and allocates new numbers without overwriting outputs', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'ollawright-empty-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const app = await serveInterface('127.0.0.1', 0, directory)
  t.after(() => app.close())
  t.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    if (input.endsWith('/api/show')) return Response.json({ capabilities: ['tools'] })
    assert.equal(JSON.parse(String(options.body)).messages.length, 2)
    return chat([], 'The required account state could not be established.')
  })
  for (const id of ['0001', '0002']) {
    const start = await app.inject({ method: 'POST', url: '/api/generation/start',
      payload: { prompt: `Open ${app.listeningOrigin}`, model: 'local', contextWindow: 32768, techniques: [] } })
    assert.equal(start.statusCode, 202)
    assert.equal(start.json().id, id)
    await expect.poll(async () => (await app.inject('/api/generation')).json().status).toBe('empty')
    assert.equal(await readFile(join(directory, `${id}_tests.md`), 'utf8'), '')
    const log = await readFile(join(directory, `${id}_log.txt`), 'utf8')
    assert.match(log, /Model reported: The required account state could not be established/)
    assert.match(log, /Generation empty\. Saved pairs: 0/)
  }
})
