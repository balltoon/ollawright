import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { RequestListener } from 'node:http'
import test from 'node:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import type { Browser } from 'playwright'
import type { TestContext } from 'node:test'
import { applicationUrl, withBrowserTools } from '../runtime/browser-mcp.ts'
import { serveInterface } from '../runtime/server.ts'
import type { GenerationJob } from '../runtime/generation.ts'
import type { ChatMessage, ToolCall } from '../runtime/ollama.ts'

const endpoint = '/api/generation'
const task = { prompt: 'Explore the approved local page.', model: 'local-test-model', thinking: false, contextWindow: 32768, techniques: [] }

function call(name: string, args: Record<string, unknown> = {}): ToolCall {
  return { function: { name, arguments: args } }
}

function stream(...chunks: Record<string, unknown>[]) {
  const bytes = new TextEncoder().encode(chunks.map((chunk) => JSON.stringify(chunk)).join('\n'))
  return new Response(new ReadableStream({
    start(controller) {
      for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7))
      controller.close()
    },
  }))
}

async function generationFixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'ollawright-exploration-'))
  let app: Awaited<ReturnType<typeof serveInterface>> | undefined
  t.after(async () => {
    if (app?.server.listening) await app.close()
    for (const entry of await readdir(directory)) await unlink(join(directory, entry))
    await rmdir(directory)
  })
  const server = await serveInterface('127.0.0.1', 0, pathToFileURL(directory + '/'))
  app = server
  return {
    app: server,
    async start(applicationUrl: string) {
      const response = await server.inject({ method: 'POST', url: `${endpoint}/start`, payload: { ...task, applicationUrl } })
      assert.equal(response.statusCode, 202)
      return response.json<GenerationJob>().id
    },
    async stop(id: string) {
      const response = await server.inject({ method: 'POST', url: `${endpoint}/stop`, payload: { id } })
      assert.equal(response.statusCode, 200)
      return response.json<GenerationJob>()
    },
    log: (id: string) => readFile(join(directory, `${id}_log.txt`), 'utf8'),
  }
}

async function localPage(t: TestContext, handler: RequestListener) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections()
  }))
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return `http://127.0.0.1:${address.port}`
}

function mockOllama(t: TestContext, chat: (options: RequestInit) => Response | Promise<Response>, vision = false) {
  t.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    const url = new URL(input)
    assert.equal(url.origin, 'http://127.0.0.1:11434')
    if (url.pathname === '/api/show') return Response.json({ capabilities: vision ? ['tools', 'vision'] : ['tools'] })
    assert.equal(url.pathname, '/api/chat')
    return chat(options)
  })
}

function trackBrowsers(t: TestContext) {
  const browsers: Browser[] = []
  const launch = chromium.launch.bind(chromium)
  t.mock.method(chromium, 'launch', async (...args: Parameters<typeof launch>) => {
    const browser = await launch(...args)
    browsers.push(browser)
    return browser
  })
  return browsers
}

test('generation streams MCP calls and retains browser state, tool errors, and images', { timeout: 15_000 }, async (t) => {
  const address = await localPage(t, (_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(
      '<button onclick="this.textContent = \'Details opened\'">Show details</button>',
    )
  })
  const { app, start, log } = await generationFixture(t)
  let requests = 0
  let cursor = ''
  mockOllama(t, (options) => {
    const { messages, tools, stream: streaming, ...settings } = JSON.parse(String(options.body)) as {
      messages: ChatMessage[]; tools: { function: { name: string; parameters: { properties?: Record<string, unknown> } } }[];
      stream: boolean; model: string; think: boolean; options: { num_ctx: number; temperature: number }
    }
    assert.deepEqual(settings, { model: task.model, think: false, options: { num_ctx: 32768, temperature: 0.6 } })
    assert.equal(streaming, true)
    assert.match(messages[0].content, /Application URL: /)
    assert.deepEqual(messages[1], { role: 'user', content: task.prompt })
    const names = tools.map((tool) => tool.function.name)
    assert.ok(names.includes('browser_snapshot') && names.includes('browser_console_messages') && names.includes('browser_network_requests'))
    for (const name of ['browser_run_code_unsafe', 'browser_evaluate', 'browser_route', 'browser_file_upload', 'browser_drop']) {
      assert.ok(!names.includes(name))
    }
    assert.ok(tools.every(({ function: tool }) => !tool.parameters.properties?.filename))

    switch (++requests) {
      case 1:
        return stream({ message: { thinking: 'Inspect' } }, { message: { thinking: ' the page.' } },
          { message: { tool_calls: [call('browser_navigate', { url: address })] } },
          { message: { tool_calls: [call('browser_snapshot')] }, done: true,
            prompt_eval_count: 20, prompt_eval_cached_count: 0, prompt_eval_duration: 2_500_000,
            eval_count: 7, eval_duration: 4_000_000, load_duration: 0, total_duration: 7_000_000 })
      case 2: {
        assert.deepEqual(messages[2], { role: 'assistant', content: '', thinking: 'Inspect the page.',
          tool_calls: [call('browser_navigate', { url: address }), call('browser_snapshot')] })
        cursor = messages[4].content.match(/Show details.*\[ref=([^\]]+)\]/)?.[1] ?? ''
        assert.ok(cursor, messages[4].content)
        return stream({ message: { tool_calls: [call('browser_click', { target: cursor }), call('browser_snapshot'),
          call('browser_take_screenshot'), call('browser_navigate', { url: 'http://127.0.0.1:1' }),
          call('browser_handle_dialog', { accept: true, promptText: 'fixture-dialog-secret' })] },
          done: true, prompt_eval_count: 60, prompt_eval_cached_count: 15, eval_count: 9 })
      }
      case 3: {
        const [snapshot, screenshot, failure, dialogFailure] = messages.slice(-4)
        assert.match(snapshot.content, /Details opened/)
        assert.equal(screenshot.role, 'tool')
        assert.equal(screenshot.content, '')
        assert.match(screenshot.images?.[0] ?? '', /^iVBOR/)
        assert.match(failure.content, /Navigation must stay within/)
        assert.match(dialogFailure.content, /can only be used when there is related modal state present/)
        return stream({ message: { content: 'Гото' } }, { message: { content: 'во.' }, done: true, done_reason: 'stop',
          prompt_eval_count: 100, prompt_eval_cached_count: 30, eval_count: 0 })
      }
      default: throw new Error('Unexpected extra Ollama request.')
    }
  }, true)

  const id = await start(`${address}/start?token=fixture-url-secret`)
  let job: GenerationJob
  do {
    await delay(20, undefined, { signal: t.signal })
    job = (await app.inject(endpoint)).json<GenerationJob>()
  } while (job.status === 'running')
  assert.equal(job.status, 'empty', job.reason)
  assert.equal(job.reason, 'Готово.')
  assert.equal(requests, 3)
  const recorded = await log(id)
  assert.ok(recorded.includes(`Tool browser_navigate called. Parameters: {"url":"${address}/start?[redacted]"}`))
  assert.ok(recorded.includes(`Tool browser_click called. Parameters: {"target":"${cursor}"}`))
  assert.match(recorded, /Tool browser_navigate failed in \d+ ms\. Result size: N\/A\. Error: Navigation must stay within/)
  assert.match(recorded, /Tool browser_take_screenshot succeeded in \d+ ms\. Result size: [1-9]\d+ bytes\./)
  assert.match(recorded, /Tool browser_handle_dialog called\. Parameters: \{"accept":true,"promptText":"\[redacted\]"\}/)
  assert.match(recorded, /Tool browser_handle_dialog failed in \d+ ms\. Result size: [1-9]\d+ bytes\. Error: ### Error\nError: The tool "browser_handle_dialog" can only be used when there is related modal state present\./)
  assert.doesNotMatch(recorded, /fixture-dialog-secret|fixture-url-secret|iVBOR/)
  assert.match(recorded, /prompt_eval_count: 20\. prompt_eval_cached_count: 0\. prompt_eval_duration: 2\.5 ms\. eval_count: 7\. eval_duration: 4 ms\. load_duration: 0 ms\. total_duration: 7 ms\./)
  assert.match(recorded, /Ollama POST \/api\/show took \d+ ms\. prompt_eval_count: N\/A\. prompt_eval_cached_count: N\/A\./)
  assert.match(recorded, /Ollama requests: 4 \(chat: 3\)\./)
  assert.match(recorded, /Playwright calls: 8\. Playwright errors: 2\./)
  assert.match(recorded, /Input tokens: 180\. Output tokens: 16\.\nCached input tokens: 45\. Uncached input tokens: 135\./)
  assert.match(recorded, /Time to first saved test case: N\/A\./)
})

test('MCP clicks a snapshot ref inside a form with a field named id', async (t) => {
  const payments = Array.from({ length: 24 }, (_, index) => {
    const number = index + 1
    return `<section><h2>Payment ${number}</h2><p>Scheduled</p>
      <form><input type="hidden" name="id" value="${number}">
        <button type="button" onclick="this.textContent = 'Opened payment ${number}'">Edit</button>
      </form></section>`
  }).join('')
  const address = await localPage(t, (_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<main>${payments}</main>`)
  })

  await withBrowserTools(applicationUrl(address), false, t.signal, async ({ callTool }) => {
    const navigate = await callTool('browser_navigate', { url: address })
    assert.equal(navigate.isError, undefined)
    const snapshot = await callTool('browser_snapshot', {})
    const text = snapshot.content.find((part) => part.type === 'text')?.text ?? ''
    const ref = text.match(/heading "Payment 16".*\n(?:[^\n]*\n)*?[^\n]*button "Edit" \[ref=([^\]]+)\]/)?.[1]
    assert.ok(ref, text)

    const found = await callTool('browser_find', { text: 'Payment 16' })
    assert.ok(found.content.some((part) => part.type === 'text' && part.text.includes(`button "Edit" [ref=${ref}]`)))
    const click = await callTool('browser_click', { target: ref })
    assert.equal(click.isError, undefined, JSON.stringify(click.content))
    const updated = await callTool('browser_snapshot', {})
    assert.ok(updated.content.some((part) => part.type === 'text' && part.text.includes('button "Opened payment 16"')))
  })
})

test('Chromium follows same-origin redirects and prevents requests to another origin', async (t) => {
  let outsideRequests = 0
  let submitted = false
  const outside = createServer((_req, res) => { outsideRequests++; res.end('Outside') })
  outside.listen(0, '127.0.0.1')
  await once(outside, 'listening')
  t.after(() => new Promise<void>((resolve) => outside.close(() => resolve())))
  const outsideBinding = outside.address()
  assert.ok(outsideBinding && typeof outsideBinding === 'object')
  const outsideOrigin = `http://127.0.0.1:${outsideBinding.port}`

  const fixture = createServer((request, response) => {
    const route = request.url
    if (route === '/cross' || route === '/same') {
      if (route === '/same' && request.method === 'POST') submitted = true
      response.writeHead(302, { Location: route === '/cross' ? `${outsideOrigin}/` : '/page' }).end()
    } else {
      response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<title>Allowed page</title><h1>Allowed page</h1>
        <img src="${outsideOrigin}/asset"><form action="/same" method="post"><button>Submit</button></form>`)
    }
  })
  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  t.after(() => new Promise<void>((resolve) => fixture.close(() => resolve())))
  const binding = fixture.address()
  assert.ok(binding && typeof binding === 'object')
  const origin = `http://127.0.0.1:${binding.port}`

  await withBrowserTools(applicationUrl(origin), false, new AbortController().signal, async ({ tools, callTool }) => {
    assert.ok(tools.every(({ function: tool }) => tool.name !== 'browser_take_screenshot'))
    const same = await callTool('browser_navigate', { url: `${origin}/same` })
    assert.equal(same.isError, undefined)
    assert.match(JSON.stringify(same.content), /Allowed page/)
    const snapshot = await callTool('browser_snapshot', {})
    const text = snapshot.content.find((part) => part.type === 'text')?.text ?? ''
    const ref = text.match(/button "Submit" \[ref=([^\]]+)\]/)?.[1]
    assert.ok(ref, text)
    const click = await callTool('browser_click', { target: ref })
    assert.equal(click.isError, undefined)
    assert.equal(submitted, true)
    const cross = await callTool('browser_navigate', { url: `${origin}/cross` })
    assert.equal(cross.isError, true)
    assert.equal(outsideRequests, 0)
  })
})

test('stopping generation during MCP navigation closes the browser and skips later tools', { timeout: 15_000 }, async (t) => {
  const requested = Promise.withResolvers<void>()
  const disconnected = Promise.withResolvers<void>()
  const address = await localPage(t, (request, response) => {
    if (request.url !== '/slow') {
      response.end('Ready')
      return
    }
    response.on('close', disconnected.resolve)
    requested.resolve()
  })
  const { start, stop, log } = await generationFixture(t)
  const browsers = trackBrowsers(t)
  let requests = 0
  mockOllama(t, () => {
    requests++
    return stream({ message: { tool_calls: [call('browser_navigate', { url: `${address}/slow` }), call('browser_snapshot')] }, done: true })
  })
  const id = await start(address)
  await Promise.race([requested.promise, once(t.signal, 'abort').then(() => t.signal.throwIfAborted())])
  assert.equal(browsers.length, 1)
  assert.equal(browsers[0].isConnected(), true)
  const stopped = await stop(id)
  assert.equal(stopped.status, 'cancelled')
  assert.match(stopped.reason ?? '', /Generation was stopped/)
  await Promise.race([disconnected.promise, once(t.signal, 'abort').then(() => t.signal.throwIfAborted())])
  assert.equal(browsers[0].isConnected(), false)
  assert.equal(requests, 1)
  const recorded = await log(id)
  assert.doesNotMatch(recorded, /Tool browser_snapshot called/)
  assert.match(recorded, /Tool browser_navigate cancelled in \d+ ms\. Result size: N\/A\. Error: .+/)
  assert.match(recorded, /Playwright calls: 2\. Playwright errors: 0\./)
})

test('stopping generation and closing the server abort Ollama and release the browser', { timeout: 15_000 }, async (t) => {
  const address = await localPage(t, (_request, response) => response.end('Ready'))
  const { app, start, stop, log } = await generationFixture(t)
  const browsers = trackBrowsers(t)
  const entered = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const signals: AbortSignal[] = []
  mockOllama(t, async (options) => {
    assert.ok(options.signal)
    entered[signals.length].resolve()
    const signal = options.signal
    signals.push(signal)
    await once(signal, 'abort')
    signal.throwIfAborted()
    assert.fail('Ollama request ended without cancellation')
  })
  for (const shutdown of [false, true]) {
    const index = Number(shutdown)
    const id = await start(address)
    await Promise.race([entered[index].promise, once(t.signal, 'abort').then(() => t.signal.throwIfAborted())])
    assert.equal(browsers[index].isConnected(), true)
    if (shutdown) {
      await app.close()
      assert.equal(app.server.listening, false)
    } else {
      assert.equal((await stop(id)).status, 'cancelled')
    }
    assert.equal(signals[index].aborted, true)
    assert.equal(browsers[index].isConnected(), false)
    assert.match(await log(id), /Generation cancelled\./)
  }
})
