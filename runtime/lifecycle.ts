import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { realpathSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const host = '127.0.0.1'
const port = 8080
const address = `http://${host}:${port}`
const root = realpathSync(fileURLToPath(new URL('..', import.meta.url)))
const installation = createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root)
  .digest('hex').slice(0, 24)
const endpointName = `ollawright-${installation}`
const controlPath = process.platform === 'win32' ? `\\\\.\\pipe\\${endpointName}`
  : process.platform === 'linux' ? `\0${endpointName}` : join(tmpdir(), `${endpointName}.sock`)

type Reply = { state: 'running' | 'stopped'; pid: number } | { state: 'error'; message: string }
type StartupReply = Reply | { state: 'already-starting' }

function errorCode(error: unknown) {
  return (error as NodeJS.ErrnoException).code
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function request(command: 'status' | 'stop'): Promise<Reply | undefined> {
  const socket = createConnection(controlPath)
  try {
    await once(socket, 'connect')
  } catch (error) {
    if (errorCode(error) === 'ENOENT' || errorCode(error) === 'ECONNREFUSED') return
    throw error
  }

  socket.setEncoding('utf8')
  socket.write(command === 'status' ? '?' : '!')
  let response = ''
  for await (const chunk of socket) response += chunk
  return JSON.parse(response) as Reply
}

async function start() {
  const existing = await request('status')
  if (existing) return printAddress(existing, true)

  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve'], {
    cwd: root,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  })
  const reply = await new Promise<StartupReply>((resolve, reject) => {
    child.once('message', (message: StartupReply) => resolve(message))
    child.once('error', reject)
    child.once('exit', (code) => reject(new Error(`The background process exited during startup (${code ?? 'signal'}).`)))
  }).finally(() => {
    if (child.connected) child.disconnect()
    child.unref()
  })

  if (reply.state === 'already-starting') {
    const running = await request('status')
    if (!running) throw new Error('The other startup process exited. Run npm start again.')
    return printAddress(running, true)
  }
  printAddress(reply, false)
}

function printAddress(reply: Reply, existing: boolean) {
  if (reply.state === 'error') throw new Error(reply.message)
  if (reply.state === 'stopped') throw new Error('ollawright is stopping. Run npm start again after it exits.')
  console.log(`ollawright is ${existing ? 'already running' : 'running'} at ${address}`)
}

async function stop() {
  const reply = await request('stop')
  if (reply?.state === 'error') throw new Error(reply.message)
  if (reply) {
    const deadline = Date.now() + 10_000
    while (true) {
      try {
        // Signal 0 only checks that the process still exists.
        process.kill(reply.pid, 0)
      } catch (error) {
        if (errorCode(error) === 'ESRCH') break
        throw error
      }
      if (Date.now() >= deadline) throw new Error('ollawright released port 8080, but its process has not exited.')
      await delay(50)
    }
  }
  console.log(reply ? 'ollawright stopped.' : 'ollawright is already stopped.')
}

async function runNpm(args: string[]) {
  const npm = process.env.npm_execpath
  if (!npm) throw new Error('Start ollawright with npm start.')
  const child = spawn(process.execPath, [npm, ...args], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk })
  child.stderr.setEncoding('utf8').on('data', (chunk) => { output += chunk })
  const [code] = await once(child, 'close')
  return { code, output }
}

async function prepareInterface() {
  const portProbe = createServer()
  await once(portProbe.listen({ host, port, exclusive: true }), 'listening')
  await new Promise<void>((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()))

  const check = await runNpm(['ls', '--all', '--include=dev'])
  if (check.code !== 0) {
    const install = await runNpm(['ci', '--include=dev', '--no-audit', '--no-fund'])
    if (install.code !== 0) throw new Error(`Dependency installation failed.\n${install.output.trim()}`)
  }

  const { build } = await import('vite')
  await build({ root, clearScreen: false })
  const { serveInterface } = await import('./server.ts')
  return serveInterface(host, port)
}

async function runInBackground() {
  const ready = Promise.withResolvers<Reply>()
  let app: Awaited<ReturnType<typeof prepareInterface>>
  let shutdown: Promise<Reply> | undefined
  const close = () => shutdown ??= (async (): Promise<Reply> => {
    const startup = await ready.promise
    if (startup.state === 'error') return startup
    try {
      await app.close()
      control.close()
      return { state: 'stopped', pid: process.pid }
    } catch (error) {
      shutdown = undefined
      return { state: 'error', message: errorMessage(error) }
    }
  })()

  const control = createServer((socket) => {
    socket.on('error', () => socket.destroy())
    socket.once('data', async (command: Buffer) => {
      const operation = command.toString()
      if (operation !== '?' && operation !== '!') return socket.destroy()
      const reply = operation === '!' ? await close() : await (shutdown ?? ready.promise)
      socket.end(JSON.stringify(reply))
    })
  })

  try {
    await once(control.listen(controlPath), 'listening')
  } catch (error) {
    if (errorCode(error) !== 'EADDRINUSE') throw error
    process.send?.({ state: 'already-starting' } satisfies StartupReply)
    return
  }

  process.once('SIGINT', () => { void close() })
  process.once('SIGTERM', () => { void close() })

  let reply: Reply
  try {
    app = await prepareInterface()
    reply = { state: 'running', pid: process.pid }
  } catch (error) {
    const message = errorCode(error) === 'EADDRINUSE'
      ? `Port ${port} is already in use by another application at ${address}.`
      : errorMessage(error)
    reply = { state: 'error', message }
    control.close()
  }
  ready.resolve(reply)
  process.send?.(reply)
}

try {
  const command = process.argv[2]
  if (command === 'start') await start()
  else if (command === 'stop') await stop()
  else if (command === 'serve') await runInBackground()
  else throw new Error('Use npm start or npm stop.')
} catch (error) {
  const message = errorMessage(error)
  if (process.send) process.send({ state: 'error', message } satisfies Reply)
  else console.error(`ollawright: ${message}`)
  process.exitCode = 1
}
