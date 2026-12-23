import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import Fastify from 'fastify'
import { chromium } from 'playwright'
import { serveInterface } from '../runtime/server.ts'
import { registerTestResultsRoutes } from '../runtime/test-results.ts'
import type { TestDocument } from '../runtime/test-results.ts'

const first = [
  '### TC-001 — Первый тест',
  '',
  '**Preconditions:**',
  '',
  '- An existing precondition',
  '',
  '**Steps:**',
  '',
  '| # | Action | Expected Result |',
  '|---|--------|-----------------|',
  '| 1 | Open A \\| B | The page opens |',
].join('\r\n')
const second = first.replace('TC-001 — Первый тест', 'TC-002 — Second test').replace('An existing precondition', 'A different precondition')
const separator = '\r\n \r\n\r\n'
const original = '\uFEFF' + first + separator + second + '\r\n'
const endpoint = '/api/test-results'

async function fixture(t: TestContext, run = '0001') {
  const directory = await mkdtemp(join(tmpdir(), 'ollawright-test-results-'))
  const source = join(directory, `${run}_tests.md`)
  const log = join(directory, `${run}_log.txt`)
  const app = Fastify()
  t.after(async () => {
    await app.close()
    for (const entry of await readdir(directory)) await unlink(join(directory, entry))
    await rmdir(directory)
  })
  await writeFile(source, original)
  await writeFile(log, 'Generation log')
  registerTestResultsRoutes(app, pathToFileURL(directory + '/'))
  return { app, source, log, directory }
}

test('the results API edits one case and rejects invalid IDs, duplicates, and stale revisions', async (t) => {
  const { app, source, log, directory } = await fixture(t)
  const opened = await app.inject({ url: endpoint })
  assert.equal(opened.statusCode, 200)
  const document = opened.json<TestDocument>()
  const [editable] = document.tests
  assert.equal(editable.steps[0].action, 'Open A | B')
  const save = (id: string) => app.inject({
    method: 'PUT',
    url: endpoint,
    payload: {
      originalId: editable.id,
      revision: document.revision,
      test: {
        id, title: 'Исправленный тест', preconditions: [],
        steps: [{ action: 'A | B', expectedResult: 'C' }],
      },
    },
  })

  assert.equal((await save('INVALID')).statusCode, 400)
  assert.equal((await save('TC-002')).statusCode, 400)
  assert.equal(await readFile(source, 'utf8'), original)
  const saved = await save('TC-003')
  assert.equal(saved.statusCode, 200)
  const markdown = await readFile(source, 'utf8')
  assert.ok(markdown.startsWith('\uFEFF### TC-003 — Исправленный тест\r\n'))
  assert.ok(markdown.endsWith(separator + second + '\r\n'))
  assert.ok(markdown.includes('| 1 | A \\| B | C |'))
  assert.equal(saved.json<TestDocument>().markdown, markdown)

  assert.equal((await save('TC-004')).statusCode, 409)
  assert.equal(await readFile(source, 'utf8'), markdown)
  assert.equal(await readFile(log, 'utf8'), 'Generation log')
  assert.deepEqual((await readdir(directory)).sort(), ['0001_log.txt', '0001_tests.md'])
})

test('Open tests validates browser files before opening a tab and saves edits by download', async (t) => {
  const { directory } = await fixture(t)
  const valid = join(directory, 'Selected tests.md')
  const other = join(directory, 'Other tests.md')
  const invalid = join(directory, 'Broken tests.md')
  await writeFile(valid, original)
  await writeFile(other, original.replace('Первый тест', 'Another test set'))
  await writeFile(invalid, first + separator + '### TC-002 — Broken case')

  const web = await serveInterface('127.0.0.1', 0)
  t.after(() => web.close())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await context.route('**/api/ollama/models', (route) => route.fulfill({ status: 503, json: { message: 'Offline' } }))
  const resultsRequests: string[] = []
  context.on('request', (request) => {
    if (new URL(request.url()).pathname === endpoint) resultsRequests.push(request.method())
  })

  const page = await context.newPage()
  await page.goto(web.listeningOrigin)
  const button = page.getByRole('button', { name: 'Open tests', exact: true })
  const selectedButton = page.getByRole('button', { name: 'Open selected tests', exact: true })
  async function checkHover(control: typeof button) {
    await control.hover()
    const color = await control.evaluate((element) => getComputedStyle(element).borderTopColor)
    assert.equal(color, 'rgb(179, 163, 255)')
  }
  await checkHover(button)
  async function choose() {
    const tabCount = context.pages().length
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()])
    assert.equal(context.pages().length, tabCount)
    assert.equal(await chooser.element().getAttribute('accept'), '.md')
    return chooser
  }

  await (await choose()).setFiles([])
  assert.equal(context.pages().length, 1)
  assert.equal(await page.getByRole('alert').count(), 0)
  for (const file of [
    invalid,
    { name: 'Empty.md', mimeType: 'text/markdown', buffer: Buffer.alloc(0) },
    { name: 'Unreadable.md', mimeType: 'text/markdown', buffer: Buffer.from([0xff, 0xff]) },
  ]) {
    await (await choose()).setFiles(file)
    await page.getByRole('alert').filter({ hasText: 'Unable to open file. Invalid or unreadable test case file.' }).waitFor()
    assert.equal(context.pages().length, 1)
  }

  async function open(file: string, filename: string) {
    const tabCount = context.pages().length
    const chooser = await choose()
    await chooser.setFiles(file)
    await checkHover(selectedButton)
    assert.equal(context.pages().length, tabCount)
    const [viewer] = await Promise.all([context.waitForEvent('page'), selectedButton.click()])
    await button.waitFor()
    await viewer.getByRole('heading', { name: filename }).waitFor()
    assert.match(viewer.url().slice(web.listeningOrigin.length), /^\/tests\?open=[\da-f-]+$/)
    await viewer.getByText('2 test cases', { exact: true }).waitFor()
    assert.equal(await page.getByRole('alert').count(), 0)
    return viewer
  }

  const viewer = await open(valid, 'Selected tests.md')
  const otherViewer = await open(other, 'Other tests.md')
  const url = viewer.url()
  assert.notEqual(otherViewer.url(), url)
  const row = viewer.locator('article').first()
  await row.getByRole('button', { name: /TC-001/ }).click()
  const edit = row.getByRole('button', { name: 'Edit', exact: true })
  const title = row.getByLabel('Title')
  await edit.click()
  await title.fill('Updated in the browser')
  const [download] = await Promise.all([
    viewer.waitForEvent('download'), row.getByRole('button', { name: 'Save', exact: true }).click(),
  ])
  assert.equal(download.suggestedFilename(), 'Selected tests.md')
  const content = await readFile((await download.path())!, 'utf8')
  assert.equal(content, original.replace('Первый тест', 'Updated in the browser'))
  const savedRow = row.getByRole('button', { name: /Updated in the browser/ })
  await savedRow.waitFor()
  await edit.click()
  await title.fill('Discard after refresh')
  await viewer.reload()
  await savedRow.waitFor()
  assert.equal(viewer.url(), url)
  await savedRow.click()
  assert.equal(await title.count(), 0)

  const unrelatedTab = await context.newPage()
  await unrelatedTab.goto(url)
  await unrelatedTab.getByRole('alert').filter({ hasText: 'Open the Markdown file again from the workspace.' }).waitFor()
  await unrelatedTab.close()

  await otherViewer.reload()
  await otherViewer.getByRole('button', { name: /Another test set/ }).waitFor()
  assert.equal(await otherViewer.getByRole('button', { name: /Updated in the browser/ }).count(), 0)
  await viewer.close()
  await otherViewer.close()
  const reopened = await open(valid, 'Selected tests.md')
  await reopened.getByRole('button', { name: /Первый тест/ }).waitFor()
  await reopened.close()
  await (await choose()).setFiles([])
  assert.equal(context.pages().length, 1)
  assert.equal(await page.getByRole('alert').count(), 0)
  assert.equal(await readFile(valid, 'utf8'), original)
  assert.deepEqual(resultsRequests, [])
})

test('the results page edits, cancels, saves, and retains the draft on errors', async (t) => {
  const { directory, source } = await fixture(t, '0004')
  const web = await serveInterface('127.0.0.1', 0, pathToFileURL(directory + '/'))
  t.after(() => web.close())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const runUrl = `${web.listeningOrigin}/tests?run=0004`
  await page.goto(runUrl)
  await page.getByText('2 test cases').waitFor()
  const row = page.locator('article').first()
  const toggle = row.getByRole('button', { name: /TC-001/ })
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  const download = page.getByRole('button', { name: 'Download tests' })
  await download.focus()
  await page.keyboard.press('Tab')
  assert.equal(await toggle.evaluate((element) => element === document.activeElement), true)
  await page.keyboard.press('Enter')
  const edit = row.getByRole('button', { name: 'Edit', exact: true })
  await edit.click()
  const title = row.getByLabel('Title')
  await title.fill('Discard this edit')
  await row.getByRole('button', { name: 'Cancel' }).click()
  await title.waitFor({ state: 'hidden' })
  await edit.click()
  assert.equal(await title.inputValue(), 'Первый тест')
  await title.fill('Discard a second edit')
  await edit.click()
  await title.waitFor({ state: 'hidden' })
  await edit.click()
  await title.fill('Discard after refresh')
  await page.reload()
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  await toggle.click()
  await edit.click()
  assert.equal(await title.inputValue(), 'Первый тест')
  assert.equal(await readFile(source, 'utf8'), original)

  await row.getByLabel('ID', { exact: true }).fill('TC-003')
  const longTitle = 'Edited title '.repeat(40).trimEnd()
  await title.fill(longTitle)
  await row.getByLabel('Preconditions').fill('First condition\nSecond condition')
  await row.getByLabel('Step 1 action').fill('Choose A | B')
  await row.getByLabel('Step 1 expected result').fill('The choice is saved')
  const save = row.getByRole('button', { name: 'Save', exact: true })
  await save.click()
  await row.getByRole('button', { name: /TC-003/ }).waitFor()
  assert.equal(await title.count(), 0)
  const saved = await readFile(source, 'utf8')
  assert.ok(saved.includes(longTitle) && saved.includes('- First condition\r\n- Second condition'))
  assert.ok(saved.includes('| Choose A \\| B | The choice is saved |'))

  await page.reload()
  await page.getByRole('button', { name: /TC-003/ }).waitFor()
  assert.equal(page.url(), runUrl)
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  assert.equal(file.suggestedFilename(), '0004_tests.md')
  assert.equal(await readFile((await file.path())!, 'utf8'), saved)

  await page.setViewportSize({ width: 390, height: 780 })
  await row.getByRole('button', { name: /TC-003/ }).click()
  await edit.click()
  await title.fill('Retain this draft')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await unlink(source)
  await save.click()
  await row.getByRole('alert').filter({ hasText: 'Could not write' }).waitFor()
  assert.equal(await title.inputValue(), 'Retain this draft')
  const external = saved.replace('Second test', 'Externally updated')
  await writeFile(source, external)
  await save.click()
  await row.getByRole('alert').filter({ hasText: 'The Markdown file changed' }).waitFor()
  assert.equal(await title.inputValue(), 'Retain this draft')
  assert.equal(await readFile(source, 'utf8'), external)
  await row.getByRole('button', { name: 'Cancel' }).click()
  await title.waitFor({ state: 'hidden' })
})
