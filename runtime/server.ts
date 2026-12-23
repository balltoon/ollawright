import { readFile, readdir } from 'node:fs/promises'
import { extname } from 'node:path'
import Fastify from 'fastify'
import { registerOllamaRoutes } from './ollama.ts'
import { registerTestResultsRoutes } from './test-results.ts'
import { registerGenerationRoutes } from './generation.ts'
import { resultsDirectory } from './result-files.ts'

export async function serveInterface(host: string, port: number, directory = resultsDirectory) {
  const app = Fastify()
  registerOllamaRoutes(app)
  const isGenerating = registerGenerationRoutes(app, directory)
  registerTestResultsRoutes(app, directory, isGenerating)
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
