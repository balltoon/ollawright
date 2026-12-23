import { readFile, readdir } from 'node:fs/promises'
import { extname } from 'node:path'
import Fastify from 'fastify'
import { registerOllamaRoutes } from './ollama.ts'
import { exploreApplication } from './exploration.ts'
import type { ExplorationOptions, ExplorationTask } from './exploration.ts'
import { registerTestResultsRoutes } from './test-results.ts'
import { registerGenerationRoutes } from './generation.ts'
import { resultsDirectory } from './result-files.ts'

declare module 'fastify' {
  interface FastifyInstance {
    explore(task: ExplorationTask, options?: ExplorationOptions): Promise<string>
  }
}

export async function serveInterface(host: string, port: number, directory = resultsDirectory) {
  const app = Fastify()
  registerOllamaRoutes(app)
  const isGenerating = registerGenerationRoutes(app, directory)
  registerTestResultsRoutes(app, directory, isGenerating)
  const shutdown = new AbortController()
  const jobs = new Set<Promise<string>>()
  app.decorate('explore', (task: ExplorationTask, { signal, onEvent = () => {} }: ExplorationOptions = {}) => {
    const job = exploreApplication(task, signal ? AbortSignal.any([signal, shutdown.signal]) : shutdown.signal, onEvent)
      .finally(() => jobs.delete(job))
    jobs.add(job)
    return job
  })
  app.addHook('preClose', async () => {
    shutdown.abort(new Error('ollawright is stopping.'))
    await Promise.allSettled(jobs)
  })
  const index = await readFile(new URL('../dist/index.html', import.meta.url))
  const assetDirectory = new URL('../dist/assets/', import.meta.url)
  const contentTypes = new Map([
    ['.js', 'text/javascript; charset=utf-8'],
    ['.css', 'text/css; charset=utf-8'],
  ])

  for (const path of ['/', '/tests', '/log']) {
    app.get(path, (_request, reply) => reply.type('text/html; charset=utf-8').send(index))
  }
  for (const asset of await readdir(assetDirectory)) {
    const contentType = contentTypes.get(extname(asset))
    if (!contentType) continue
    const content = await readFile(new URL(asset, assetDirectory))
    app.get(`/assets/${asset}`, (_request, reply) => reply.type(contentType).send(content))
  }

  await app.listen({ host, port })
  return app
}
