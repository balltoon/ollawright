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
      stream: boolean; model: string; think: boolean; options: { num_ctx: number }
    }
    assert.deepEqual(settings, { model: task.model, think: false, options: { num_ctx: 32768 } })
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
          { message: { tool_calls: [call('browser_snapshot')] }, done: true, prompt_eval_count: 20, eval_count: 7 })
      case 2: {
        assert.deepEqual(messages[2], { role: 'assistant', content: '', thinking: 'Inspect the page.',
          tool_calls: [call('browser_navigate', { url: address }), call('browser_snapshot')] })
        cursor = messages[4].content.match(/Show details.*\[ref=([^\]]+)\]/)?.[1] ?? ''
        assert.ok(cursor, messages[4].content)
        return stream({ message: { tool_calls: [call('browser_click', { target: cursor }), call('browser_snapshot'),
          call('browser_take_screenshot'), call('browser_navigate', { url: 'http://127.0.0.1:1' })] }, done: true })
      }
      case 3: {
        const [snapshot, screenshot, failure] = messages.slice(-3)
        assert.match(snapshot.content, /Details opened/)
        assert.equal(screenshot.role, 'tool')
        assert.equal(screenshot.content, '')
        assert.match(screenshot.images?.[0] ?? '', /^iVBOR/)
        assert.match(failure.content, /Navigation must stay within/)
        return stream({ message: { content: 'Гото' } }, { message: { content: 'во.' }, done: true, done_reason: 'stop' })
      }
      default: throw new Error('Unexpected extra Ollama request.')
    }
  }, true)

  const id = await start(address)
  let job: GenerationJob
  do {
    await delay(20, undefined, { signal: t.signal })
    job = (await app.inject(endpoint)).json<GenerationJob>()
  } while (job.status === 'running')
  assert.equal(job.status, 'empty')
  assert.equal(job.reason, 'Готово.')
  assert.equal(requests, 3)
  assert.match(await log(id), /Tool browser_navigate failed/)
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
  assert.doesNotMatch(await log(id), /Tool browser_snapshot called/)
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
