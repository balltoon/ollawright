import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { applicationUrl, withBrowserTools } from '../runtime/browser-mcp.ts'
import { serveInterface } from '../runtime/server.ts'
import type { ExplorationEvent } from '../runtime/exploration.ts'
import type { ChatMessage, ToolCall } from '../runtime/ollama.ts'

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

test('exploration streams native tool calls and retains browser state, errors, and images', async (t) => {
  const app = await serveInterface('127.0.0.1', 0)
  t.after(() => app.close())
  const address = app.listeningOrigin
  const prompt = `Открой ${address}.\nВерни названия техник.`
  const model = 'local-test-model'
  const events: ExplorationEvent[] = []
  let requests = 0
  let cursor = ''

  t.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    const url = new URL(input)
    assert.equal(url.origin, 'http://127.0.0.1:11434')
    if (url.pathname === '/api/show') return Response.json({ capabilities: ['tools', 'vision'] })
    assert.equal(url.pathname, '/api/chat')
    const { messages, tools, stream: streaming, ...settings } = JSON.parse(String(options.body)) as {
      messages: ChatMessage[]; tools: { function: { name: string; parameters: { properties?: Record<string, unknown> } } }[];
      stream: boolean; model: string; think: boolean; options: { num_ctx: number }
    }
    assert.deepEqual(settings, { model, think: false, options: { num_ctx: 32768 } })
    assert.equal(streaming, true)
    assert.deepEqual(messages[0], { role: 'user', content: prompt })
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
        assert.deepEqual(messages[1], { role: 'assistant', content: '', thinking: 'Inspect the page.',
          tool_calls: [call('browser_navigate', { url: address }), call('browser_snapshot')] })
        cursor = messages[3].content.match(/Test design techniques.*\[ref=([^\]]+)\]/)?.[1] ?? ''
        assert.ok(cursor, messages[3].content)
        return stream({ message: { tool_calls: [call('browser_click', { target: cursor }), call('browser_snapshot'),
          call('browser_take_screenshot'), call('browser_navigate', { url: 'http://127.0.0.1:1' })] }, done: true })
      }
      case 3: {
        const [, , , , , , snapshot, screenshot, failure] = messages
        assert.match(snapshot.content, /Boundary Value Analysis/i)
        assert.equal(screenshot.role, 'tool')
        assert.equal(screenshot.content, '')
        assert.match(screenshot.images?.[0] ?? '', /^iVBOR/)
        assert.match(failure.content, /Navigation must stay within/)
        return stream({ message: { content: 'Гото' } }, { message: { content: 'во.' }, done: true, done_reason: 'stop' })
      }
      default: throw new Error('Unexpected extra Ollama request.')
    }
  })

  assert.equal(await app.explore({ applicationUrl: address, prompt, model, thinking: false, contextWindow: 32768 }, {
    onEvent: (event) => events.push(event),
  }), 'Готово.')
  assert.equal(requests, 3)
  assert.deepEqual(events.flatMap((event) => event.type === 'content' ? [event.text] : []), ['Гото', 'во.'])
  assert.ok(events.some((event) => event.type === 'tool-result' && event.isError))
  const end = events.at(-1)
  assert.equal(end?.type === 'end' && end.outcome, 'completed')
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

test('cancelling an active navigation closes the browser connection and skips later calls', async (t) => {
  const requested = Promise.withResolvers<void>()
  const disconnected = Promise.withResolvers<void>()
  const fixture = createServer((_request, response) => {
    response.on('close', disconnected.resolve)
    requested.resolve()
  })
  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  t.after(() => new Promise<void>((resolve) => fixture.close(() => resolve())))
  const binding = fixture.address()
  assert.ok(binding && typeof binding === 'object')
  const address = `http://127.0.0.1:${binding.port}`
  const app = await serveInterface('127.0.0.1', 0)
  t.after(() => app.close())

  t.mock.method(globalThis, 'fetch', async (input: string) => {
    if (input.endsWith('/api/show')) return Response.json({ capabilities: ['tools'] })
    return stream({ message: { tool_calls: [call('browser_navigate', { url: address }), call('browser_snapshot')] }, done: true })
  })
  const controller = new AbortController()
  const calls: string[] = []
  const job = app.explore({ applicationUrl: address, prompt: `Open ${address}`, model: 'local', contextWindow: 32768 }, {
    signal: controller.signal,
    onEvent(event) { if (event.type === 'tool-call') calls.push(event.name) },
  })
  const cancelled = assert.rejects(job, /Cancelled while navigating/)
  await requested.promise
  controller.abort(new Error('Cancelled while navigating'))
  await cancelled
  await disconnected.promise
  assert.deepEqual(calls, ['browser_navigate'])
})

test('cancellation and application shutdown abort Ollama and settle active jobs', async (t) => {
  const app = await serveInterface('127.0.0.1', 0)
  t.after(() => app.close())
  const entered = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const signals: AbortSignal[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
    if (input.endsWith('/api/show')) return Response.json({ capabilities: ['tools'] })
    assert.ok(input.endsWith('/api/chat') && options.signal)
    entered[signals.length].resolve()
    const signal = options.signal
    signals.push(signal)
    await once(signal, 'abort')
    signal.throwIfAborted()
  })
  const task = { applicationUrl: app.listeningOrigin, prompt: 'Explore the approved local page.', model: 'local-test-model', contextWindow: 32768 }
  const controller = new AbortController()
  const events: ExplorationEvent[] = []
  const first = app.explore(task, { signal: controller.signal, onEvent: (event) => events.push(event) })
  await entered[0].promise
  controller.abort(new Error('Cancelled by caller'))
  await assert.rejects(first, /Cancelled by caller/)
  assert.equal(signals[0].aborted, true)
  const end = events.at(-1)
  assert.equal(end?.type === 'end' && end.outcome, 'cancelled')

  const next = app.explore(task)
  const stopped = assert.rejects(next, /ollawright is stopping/)
  await entered[1].promise
  await app.close()
  await stopped
  assert.equal(signals[1].aborted, true)
})
