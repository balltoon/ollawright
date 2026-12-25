import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { applicationUrl } from '../runtime/browser-mcp.ts'
import type { GenerationJob } from '../runtime/generation.ts'
import type { ChatMessage, ToolCall } from '../runtime/ollama.ts'
import { serveInterface } from '../runtime/server.ts'

const endpoint = '/api/generation'
const techniquesDirectory = new URL('../few-shots/', import.meta.url)
const testCase = (id: string) => `### ${id} — Confirm the result\n\n**Steps:**\n\n| # | Action | Expected Result |\n|---|---|---|\n| 1 | Submit the form | The result appears |`
const save = (id: string) => ({ function: { name: 'save_test_case', arguments: { markdown: testCase(id) } } })
const task = {
  model: 'local-fixture',
  thinking: false,
  contextWindow: 65536,
  prompt: '  Check http://localhost:1. Password: fixture-secret\n',
  techniques: ['boundary-value-analysis.md'],
}

function reply(toolCalls: ToolCall[] = [], final = '') {
  return new Response([
    { message: { thinking: 'private reasoning', content: final, tool_calls: toolCalls } },
    { done: true, done_reason: 'stop', prompt_eval_count: 30, eval_count: 7 },
  ].map((chunk) => JSON.stringify(chunk)).join('\n'))
}

type ChatBody = {
  model: string; messages: ChatMessage[]; tools: { function: { name: string } }[]
  stream: boolean; think: boolean; options: { num_ctx: number }
}

function mockOllama(t: TestContext, chat: (body: ChatBody, signal: AbortSignal) => Response | Promise<Response>) {
  t.mock.method(globalThis, 'fetch', async (input: string, options?: RequestInit) => {
    const url = new URL(input)
    assert.equal(url.origin, 'http://127.0.0.1:11434')
    if (url.pathname === '/api/tags') return Response.json({ models: [{ name: task.model }] })
    if (url.pathname === '/api/show') return Response.json({
      capabilities: ['tools'],
      thinking: { values: [false, true], default: false },
      model_info: { 'general.architecture': 'fixture', 'fixture.context_length': 65536 },
    })
    assert.equal(url.pathname, '/api/chat')
    return chat(JSON.parse(String(options?.body)), options?.signal as AbortSignal)
  })
}

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'ollawright-generation-'))
  const app = await serveInterface('127.0.0.1', 0, pathToFileURL(directory + '/'))
  t.after(async () => {
    await app.close()
    for (const entry of await readdir(directory)) await unlink(join(directory, entry))
    await rmdir(directory)
  })
  return { app, directory }
}

async function temporaryTechnique(t: TestContext, filename: string, markdown: string) {
  const file = new URL(encodeURIComponent(filename), techniquesDirectory)
  await writeFile(file, markdown, { flag: 'wx' })
  t.after(() => rm(file, { force: true }))
  return file
}

test('both Refresh buttons animate and refreshing models keeps the toolbar stable', async (t) => {
  const { app } = await fixture(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const release = Promise.withResolvers<void>()
  let modelRequests = 0
  await page.route('**/api/ollama/models', async (route) => {
    if (++modelRequests === 1) return route.fulfill({ json: [task.model] })
    await release.promise
    await route.fulfill({ json: [task.model, 'a-much-longer-model-name-with-a-version:latest'] })
  })
  await page.route('**/api/ollama/model', (route) => route.fulfill({
    json: { thinking: [false, true], thinkingDefault: false, contextMaximum: 65536 },
  }))
  await page.goto(app.listeningOrigin)
  const model = page.locator('select[name="model"]')
  const thinking = page.getByLabel('Thinking')
  const context = page.getByLabel('Context window')
  await thinking.selectOption('true')
  await context.selectOption('32768')

  const toolbarLayout = () => page.locator('.toolbar, .toolbar h1, .toolbar select, .toolbar button, .connection')
    .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON()))
  const before = await toolbarLayout()
  for (const label of ['Refresh models', 'Refresh test design techniques']) {
    const button = page.getByRole('button', { name: label, exact: true })
    const icon = button.locator('span')
    await button.hover()
    const box = await button.boundingBox()
    const style = () => button.evaluate((element) => {
      const { borderColor, backgroundColor, cursor } = getComputedStyle(element)
      return { borderColor, backgroundColor, cursor }
    })
    const hovered = await style()
    assert.equal(hovered.cursor, 'pointer')
    assert.equal(hovered.borderColor, 'rgb(179, 163, 255)')
    await page.mouse.down()
    assert.notEqual((await style()).backgroundColor, hovered.backgroundColor)
    assert.deepEqual(await button.boundingBox(), box)
    await page.mouse.up()
    await icon.locator('xpath=self::*[@data-spinning="true"]').waitFor()

    if (label === 'Refresh models') {
      assert.equal(await button.getAttribute('aria-busy'), 'true')
      assert.deepEqual(await toolbarLayout(), before)
      assert.equal(await model.inputValue(), task.model)
      assert.equal(await model.locator('option').count(), 1)
      assert.equal(await thinking.inputValue(), 'true')
      assert.equal(await context.inputValue(), '32768')
      release.resolve()
      await model.locator('option[value="a-much-longer-model-name-with-a-version:latest"]').waitFor({ state: 'attached' })
      assert.equal(await model.inputValue(), task.model)
      assert.equal(await thinking.inputValue(), 'true')
      assert.equal(await context.inputValue(), '32768')
      assert.deepEqual(await toolbarLayout(), before)
    }
    await icon.locator('xpath=self::*[@data-spinning="false"]').waitFor()
    assert.deepEqual(await button.boundingBox(), box)
  }
})

test('Refresh reconciles technique files and preserves the selection of files still present', async (t) => {
  const { app } = await fixture(t)
  mockOllama(t, () => assert.fail('This test does not generate test cases'))
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.goto(app.listeningOrigin)

  const summary = page.locator('.technique-picker summary')
  const options = page.getByRole('group', { name: 'Test design techniques' })
  const refresh = page.getByRole('button', { name: 'Refresh test design techniques' })
  const existing = options.getByRole('checkbox', { name: 'Boundary value analysis', exact: true })
  const state = () => options.locator('label').evaluateAll((labels) => labels.map((label) => ({
    name: label.textContent?.trim(),
    filename: label.querySelector('input')?.value,
    checked: label.querySelector('input')?.checked,
  })))
  const selected = () => page.locator('input[name="technique"]:checked').evaluateAll((inputs) =>
    inputs.map((input) => (input as HTMLInputElement).value))

  async function refreshList() {
    const [response] = await Promise.all([
      page.waitForResponse((candidate) => new URL(candidate.url()).pathname === '/api/techniques'),
      refresh.click(),
    ])
    assert.equal(response.status(), 200)
    if (!await options.isVisible()) await summary.click()
  }

  await summary.click()
  await existing.waitFor()
  const initial = await state()
  assert.ok(initial.every(({ checked }) => !checked))
  await existing.check()
  const originalSelection = await state()

  const id = randomUUID()
  const addedFilename = `temporary-technique_${id}.md`
  const renamedFilename = `renamed technique ${id}.md`
  const file = await temporaryTechnique(t, addedFilename, '# Heading unrelated to the filename')
  const renamed = new URL(encodeURIComponent(renamedFilename), techniquesDirectory)
  await temporaryTechnique(t, `ignore-technique_${id}.txt`, '# Ignore this file')
  await refreshList()

  const idLabel = id.replaceAll('-', ' ')
  const added = options.getByRole('checkbox', { name: `Temporary technique ${idLabel}`, exact: true })
  await added.waitFor()
  assert.equal(await added.isChecked(), false)
  assert.equal(await options.getByRole('checkbox').count(), initial.length + 1)
  assert.equal(await options.getByRole('checkbox', { name: /Ignore technique/ }).count(), 0)
  await added.check()
  assert.deepEqual(await selected(), ['boundary-value-analysis.md', addedFilename])

  await rename(file, renamed)
  t.after(() => rm(renamed, { force: true }))
  await refreshList()
  const replacement = options.getByRole('checkbox', { name: `Renamed technique ${idLabel}`, exact: true })
  await replacement.waitFor()
  assert.equal(await added.count(), 0)
  assert.equal(await replacement.isChecked(), false)
  assert.deepEqual(await selected(), ['boundary-value-analysis.md'])
  await replacement.check()
  assert.deepEqual(await selected(), ['boundary-value-analysis.md', renamedFilename])

  await unlink(renamed)
  await refreshList()
  await replacement.waitFor({ state: 'detached' })
  assert.deepEqual(await state(), originalSelection)
  assert.deepEqual(await selected(), ['boundary-value-analysis.md'])
})

test('the next generation reads the updated content of a selected technique', async (t) => {
  const filename = `temporary context ${randomUUID()}.md`
  const file = await temporaryTechnique(t, filename, '# Initial heading\n\nInitial technique content.')
  const { app } = await fixture(t)
  const systemPrompts: string[] = []
  mockOllama(t, (body) => {
    if (body.messages.length !== 2) return reply()
    systemPrompts.push(body.messages[0].content)
    return reply([save('TC-001')])
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.goto(app.listeningOrigin)
  await page.getByLabel('Context window').locator('option[value="65536"]').waitFor({ state: 'attached' })
  await page.getByLabel('Prompt').fill('Check the fixture')
  await page.locator('.technique-picker summary').click()
  const technique = page.locator('input[name="technique"]').and(page.locator(`[value="${filename}"]`))
  await technique.check()

  async function generate(run: string) {
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await page.locator(`a[href="/tests?run=${run}"]`).waitFor()
    await page.getByText(/Generation completed/).waitFor()
  }

  await generate('0001')
  await writeFile(file, '# Updated heading\n\nUpdated technique content.')
  assert.equal(await technique.isChecked(), true)
  await generate('0002')
  assert.equal(systemPrompts.length, 2)
  assert.match(systemPrompts[0], /Selected test design techniques:\s+# Initial heading\s+Initial technique content\./)
  assert.match(systemPrompts[1], /Selected test design techniques:\s+# Updated heading\s+Updated technique content\./)
  assert.doesNotMatch(systemPrompts[1], /Initial technique content/)
})

test('Application URL normalizes domains, localhost and IP addresses and rejects invalid addresses', () => {
  for (const [given, normalized] of [
    ['example.com:80/a?b=c', 'https://example.com:80/a?b=c'],
    ['localhost:8080/start', 'http://localhost:8080/start'],
    ['127.0.0.1:8080', 'http://127.0.0.1:8080/'],
    ['[::1]:8080/start', 'http://[::1]:8080/start'],
    ['::1', 'http://[::1]/'],
    ['http://example.com/path', 'http://example.com/path'],
  ]) assert.equal(applicationUrl(given).href, normalized)
  for (const invalid of ['not a url', 'http:///missing-host', 'ftp://example.com', 'https://u:p@example.com', 'localhost:99999']) {
    assert.throws(() => applicationUrl(invalid), /valid HTTP or HTTPS Application URL/)
  }
})

test('prompt-only generation sends selected context once, saves sequentially and retains results after Stop', async (t) => {
  const { app, directory } = await fixture(t)
  await writeFile(join(directory, '0001_tests.md'), 'Existing output')
  const selected = await readFile(new URL('../few-shots/boundary-value-analysis.md', import.meta.url), 'utf8')
  const instruction = await readFile(new URL('../prompts/test-generation.md', import.meta.url), 'utf8')
  const waiting = Promise.withResolvers<void>()
  let requests = 0
  mockOllama(t, async (body, signal) => {
    assert.equal(body.model, task.model)
    assert.equal(body.think, false)
    assert.equal(body.options.num_ctx, task.contextWindow)
    assert.equal(body.stream, true)
    assert.deepEqual(body.tools.map(({ function: item }) => item.name), ['save_test_case'])
    assert.deepEqual(body.messages.slice(0, 2), [
      { role: 'system', content: `${instruction}\n\nSelected test design techniques:\n\n${selected}` },
      { role: 'user', content: task.prompt },
    ])
    assert.equal(body.messages.filter(({ role }) => role === 'system').length, 1)
    assert.equal(body.messages.filter(({ role }) => role === 'user').length, 1)
    switch (++requests) {
      case 1: return reply([save('TC-002')])
      case 2:
        assert.equal(body.messages.at(-1)?.content, 'The next test case ID must be TC-001.')
        return reply([save('TC-001')])
      case 3:
        assert.equal(body.messages.at(-1)?.content, 'Saved TC-001.')
        return reply([save('TC-002')])
      case 4:
        assert.equal(body.messages.at(-1)?.content, 'Saved TC-002.')
        waiting.resolve()
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      default: return reply([], 'The requirements need more detail.')
    }
  })
  const start = (applicationUrl: string) => app.inject({ method: 'POST', url: `${endpoint}/start`, payload: { ...task, applicationUrl } })
  assert.equal((await start('ftp://example.com')).statusCode, 400)
  assert.deepEqual(await readdir(directory), ['0001_tests.md'])

  const started = await start('')
  assert.equal(started.statusCode, 202)
  const { id } = started.json<GenerationJob>()
  assert.equal(id, '0002')
  await Promise.race([waiting.promise, setTimeout(5000, 'timeout', { ref: false }).then(() => assert.fail('Generation did not reach the stop point'))])
  assert.equal((await start('')).statusCode, 409)
  assert.equal((await app.inject({ method: 'PUT', url: '/api/test-results?run=0002', payload: { revision: '', originalId: '' } })).statusCode, 409)
  const stopped = (await app.inject({ method: 'POST', url: `${endpoint}/stop`, payload: { id } })).json<GenerationJob>()
  assert.equal(stopped.status, 'cancelled')
  assert.equal(stopped.count, 2)
  assert.equal(await readFile(join(directory, '0002_tests.md'), 'utf8'), `${testCase('TC-001')}\n\n${testCase('TC-002')}\n`)
  assert.equal(await readFile(join(directory, '0001_tests.md'), 'utf8'), 'Existing output')

  const log = await readFile(join(directory, '0002_log.txt'), 'utf8')
  assert.match(log, /Password:\s*\[redacted\]/i)
  assert.match(log, /prompt_eval_count: 30\. prompt_eval_cached_count: N\/A\. prompt_eval_duration: N\/A\. eval_count: 7/)
  assert.match(log, /First test case saved after \d+ ms/)
  assert.match(log, /Generation cancelled\. Saved test cases: 2/)
  assert.match(log, /Ollama requests: 5 \(chat: 4\)\./)
  assert.match(log, /Playwright calls: 0\. Playwright errors: 0\./)
  assert.match(log, /Input tokens: 90 \(reported by 3\/4 chat requests\)\. Output tokens: 21 \(reported by 3\/4 chat requests\)\./)
  assert.match(log, /Cached input tokens: N\/A\. Uncached input tokens: N\/A\./)
  assert.match(log, /Time to first saved test case: \d+ ms\.\nTotal generation time: \d+ ms\.\n$/)
  assert.doesNotMatch(log, /fixture-secret|private reasoning/)
  assert.equal((await start('')).json<GenerationJob>().id, '0003')
  let empty: GenerationJob | undefined
  for (let attempt = 0; attempt < 50; attempt++) {
    empty = (await app.inject(endpoint)).json<GenerationJob>()
    if (empty.finishedAt) break
    await setTimeout(20)
  }
  assert.equal(empty?.status, 'empty')
  assert.equal(empty?.count, 0)
})

test('browser generation opens the start URL, navigates within the origin and updates result tabs', async (t) => {
  const { app } = await fixture(t)
  const visited: string[] = []
  const target = createServer((request, response) => {
    visited.push(request.url ?? '')
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    response.end('<title>Test fixture</title><h1>Snapshot content omitted from the log</h1>')
  })
  target.listen(0, '127.0.0.1')
  await once(target, 'listening')
  t.after(() => new Promise<void>((resolve, reject) => target.close((error) => error ? reject(error) : resolve())))
  const address = target.address()
  assert.ok(address && typeof address === 'object')
  const host = `127.0.0.1:${address.port}`
  const release = Promise.withResolvers<void>()
  let requests = 0
  mockOllama(t, async (body, signal) => {
    assert.ok(body.tools.some(({ function: item }) => item.name === 'browser_navigate'))
    assert.ok(body.tools.some(({ function: item }) => item.name === 'save_test_case'))
    assert.match(body.messages[0].content, new RegExp(`Application URL: http://${host}/start`))
    assert.equal(body.messages[1].content, 'Check the fixture')
    if (++requests === 1) {
      assert.ok(visited.includes('/start?example=1'))
      await Promise.race([release.promise, once(signal, 'abort')])
      return reply([{ function: { name: 'browser_navigate', arguments: { url: `http://${host}/details` } } }])
    }
    assert.ok(visited.includes('/details'))
    return requests === 2 ? reply([save('TC-001')]) : reply()
  })

  const browser = await chromium.launch()
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  await page.goto(app.listeningOrigin)
  await page.getByLabel('Context window').locator('option[value="65536"]').waitFor({ state: 'attached' })
  await page.getByLabel('Prompt').fill('Check the fixture')
  await page.getByLabel('Application URL').fill(`${host}/start?example=1`)
  const startButton = page.getByRole('button', { name: 'Start', exact: true })
  const position = await startButton.boundingBox()
  await startButton.click()
  const stopButton = page.getByRole('button', { name: 'Stop', exact: true })
  await stopButton.waitFor()
  assert.deepEqual(await stopButton.boundingBox(), position)
  const [results] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Open tests' }).click()])
  const [log] = await Promise.all([context.waitForEvent('page'), page.getByRole('link', { name: 'Open log' }).click()])
  await results.getByText('0 test cases', { exact: true }).waitFor()
  await log.getByRole('heading', { name: '0001_log.txt' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1280)
  await page.close()
  release.resolve()
  await results.getByText('1 test case', { exact: true }).waitFor()
  await results.getByRole('button', { name: /TC-001/ }).click()
  await results.getByRole('button', { name: 'Edit' }).waitFor()
  await log.getByText(/Generation completed\. Saved test cases: 1/).waitFor()
  const logText = await log.locator('pre').innerText()
  assert.match(logText, /Tool browser_navigate succeeded/)
  assert.doesNotMatch(logText, /Snapshot content omitted|private reasoning/)
  const reopened = await context.newPage()
  await reopened.goto(app.listeningOrigin)
  await reopened.getByText(/Generation completed/).waitFor()
  await reopened.getByRole('button', { name: 'Start', exact: true }).waitFor()
})

test('the generation button returns to Start after stopping or failing', async (t) => {
  const { app } = await fixture(t)
  const waiting = Promise.withResolvers<void>()
  let requests = 0
  mockOllama(t, async (_body, signal) => {
    if (++requests > 1) return Response.json({ error: 'Mock generation failure' }, { status: 503 })
    waiting.resolve()
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.goto(app.listeningOrigin)
  await page.getByLabel('Context window').locator('option[value="65536"]').waitFor({ state: 'attached' })
  await page.getByLabel('Prompt').fill('Check the fixture')
  const start = page.getByRole('button', { name: 'Start', exact: true })
  const stop = page.getByRole('button', { name: 'Stop', exact: true })
  const initial = await start.boundingBox()
  await start.click()
  await Promise.race([waiting.promise, setTimeout(5000, 'timeout', { ref: false }).then(() => assert.fail('Generation did not start'))])
  await stop.click()
  await page.getByText(/Generation stopped\./).waitFor()
  assert.deepEqual(await start.boundingBox(), initial)
  await start.click()
  await page.getByText(/Generation failed\./).waitFor()
  await start.waitFor()
  assert.equal(await stop.count(), 0)
})
