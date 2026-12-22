import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { createConnection } from '@playwright/mcp'
import { chromium } from 'playwright'

const browserTools = new Set([
  'browser_navigate', 'browser_navigate_back', 'browser_snapshot', 'browser_find',
  'browser_click', 'browser_hover', 'browser_drag', 'browser_select_option',
  'browser_fill_form', 'browser_type', 'browser_press_key', 'browser_wait_for',
  'browser_tabs', 'browser_handle_dialog', 'browser_resize', 'browser_emulate_media',
  'browser_mouse_move_xy', 'browser_mouse_click_xy', 'browser_mouse_drag_xy',
  'browser_mouse_down', 'browser_mouse_up', 'browser_mouse_wheel',
  'browser_take_screenshot', 'browser_console_messages', 'browser_network_requests', 'browser_network_request',
])

export function applicationUrl(value: string) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !/^(?:[a-z0-9_][a-z0-9_.-]*|\[[0-9a-f:]+\])$/i.test(url.hostname)) {
    throw new Error('The application URL must be an HTTP or HTTPS address without embedded credentials.')
  }
  return url
}

function publicSchema({ name, inputSchema }: Tool) {
  if (!inputSchema.properties) return inputSchema
  const properties = { ...inputSchema.properties }
  delete properties.filename
  if (name === 'browser_tabs') delete properties.isolatedContext
  return { ...inputSchema, properties }
}

type BrowserTools = {
  tools: { type: 'function'; function: { name: string; description?: string; parameters: Tool['inputSchema'] } }[]
  callTool: (name: string, args: Record<string, unknown>) => Promise<CallToolResult>
}

type McpBrowserContext = Awaited<ReturnType<NonNullable<Parameters<typeof createConnection>[1]>>>

export async function withBrowserTools<T>(url: URL, vision: boolean, signal: AbortSignal, run: (browser: BrowserTools) => Promise<T>) {
  signal.throwIfAborted()
  const outputDir = await mkdtemp(join(tmpdir(), 'ollawright-browser-'))
  try {
    const endpoint = `${url.hostname}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`
    const websocket = url.protocol === 'https:' ? 'wss' : 'ws'
    const browser = await chromium.launch({
      headless: true,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      // Chromium checks the proxy bypass rules again for each redirect destination.
      args: [
        '--proxy-server=http://blocked.invalid:80',
        `--proxy-bypass-list=<-loopback>;${url.protocol}//${endpoint};${websocket}://${endpoint}`,
        '--host-resolver-rules=MAP blocked.invalid ~NOTFOUND',
        '--dns-prefetch-disable',
        '--disable-quic',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      ],
    })
    try {
      signal.throwIfAborted()
      const context = await browser.newContext({ acceptDownloads: false })
      // The MCP package declares its own Playwright types for the supplied context.
      const mcpContext = context as unknown as McpBrowserContext
      const server = await createConnection({
        // This context is already isolated. MCP must use it instead of creating another one.
        browser: { isolated: false },
        capabilities: vision ? ['vision', 'network'] : ['network'],
        network: { allowedOrigins: [url.origin] },
        allowUnrestrictedFileAccess: false,
        webmcp: false,
        codegen: 'none',
        imageResponses: 'only',
        // The explicit snapshot tool returns inline text instead of an automatic file link.
        snapshot: { mode: 'none' },
        timeouts: { idle: 0 },
        outputDir,
      }, async () => mcpContext)
      const client = new Client({ name: 'ollawright', version: '0.1.0' })
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      try {
        await server.connect(serverTransport)
        await client.connect(clientTransport)
        signal.throwIfAborted()

        const listed: Tool[] = []
        let cursor: string | undefined
        do {
          const page = await client.listTools({ cursor }, { signal })
          listed.push(...page.tools)
          cursor = page.nextCursor
        } while (cursor)

        const tools = listed.filter(({ name }) => browserTools.has(name) && (vision || name !== 'browser_take_screenshot'))
          .map((tool) => ({ type: 'function' as const, function: {
            name: tool.name, description: tool.description, parameters: publicSchema(tool),
          } }))
        const names = new Set(tools.map((tool) => tool.function.name))

        return await run({
          tools,
          async callTool(name, args) {
            signal.throwIfAborted()
            if (!names.has(name)) throw new Error(`Browser tool is unavailable: ${name}.`)
            if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool arguments must be an object.')
            if (Object.hasOwn(args, 'filename') || Object.hasOwn(args, 'isolatedContext')) {
              throw new Error('File paths and additional browser contexts are unavailable.')
            }
            if ((name === 'browser_navigate' || name === 'browser_tabs') && args.url !== undefined &&
                (typeof args.url !== 'string' || applicationUrl(args.url).origin !== url.origin)) {
              throw new Error(`Navigation must stay within ${url.origin}.`)
            }
            const result = await client.callTool({ name, arguments: args }, CallToolResultSchema, { signal })
            return CallToolResultSchema.parse(result)
          },
        })
      } finally {
        try { await client.close() } finally { await server.close() }
      }
    } finally {
      await browser.close()
    }
  } finally {
    await rm(outputDir, { recursive: true, force: true })
  }
}
