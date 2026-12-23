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

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'ollawright-test-results-'))
  const source = join(directory, '0001_tests.md')
  const log = join(directory, '0001_log.txt')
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

test('opening a selected file checks its suffix, readability, and every test case', async (t) => {
  const { app, directory, source } = await fixture(t)
  const open = (file: string) => app.inject({ url: `${endpoint}?${new URLSearchParams({ file })}` })
  const [valid, wrongExtension, missing, outside] = await Promise.all([
    open('0001_tests.md'), open('0001_log.txt'), open('missing.md'), open('../outside.md'),
  ])
  assert.equal(valid.statusCode, 200)
  assert.deepEqual(valid.json<TestDocument>().tests.map(({ id }) => id), ['TC-001', 'TC-002'])
  for (const [response, message] of [
    [wrongExtension, 'Only Markdown (.md) files are supported.'],
    [missing, 'Unable to read the selected file.'],
    [outside, 'Unable to read the selected file.'],
  ] as const) {
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().message, message)
  }

  const filename = 'selected.md'
  for (const [markdown, message] of [
    ['\uFEFF \r\n', 'The selected file is empty.'],
    [first + separator + second.replace('TC-002', 'TC-001'), 'Unsupported test case format.'],
    [first + separator + second.replace('Open A \\| B', ''), 'Unsupported test case format.'],
    [first + separator + '### TC-002 - Invalid heading', 'Unsupported test case format.'],
  ]) {
    const path = join(directory, filename)
    await writeFile(path, markdown)
    const rejected = await open(filename)
    assert.equal(rejected.statusCode, 400)
    assert.equal(rejected.json().message, message)
    assert.equal(await readFile(path, 'utf8'), markdown)
  }
  assert.equal(await readFile(source, 'utf8'), original)
})

test('the results page edits, cancels, saves, and retains the draft on errors', async (t) => {
  const { app, source } = await fixture(t)
  const web = await serveInterface('127.0.0.1', 0)
  t.after(() => web.close())
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.route(`**${endpoint}`, async (route) => {
    const request = route.request()
    const response = await app.inject({
      url: endpoint, method: request.method() === 'PUT' ? 'PUT' : 'GET',
      headers: request.headers(), payload: request.postData() ?? '',
    })
    await route.fulfill({ status: response.statusCode, contentType: 'application/json', body: response.body })
  })

  await page.goto(`${web.listeningOrigin}/tests`)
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

  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  assert.equal(file.suggestedFilename(), '0001_tests.md')
  assert.equal(await readFile((await file.path())!, 'utf8'), saved)

  await page.setViewportSize({ width: 390, height: 780 })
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
