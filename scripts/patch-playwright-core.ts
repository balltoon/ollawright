import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
// Resolve from the Playwright package that creates the browser context.
const requireFromPlaywright = createRequire(require.resolve('playwright/package.json'))
const { version } = requireFromPlaywright('playwright-core/package.json') as { version: string }

if (version !== '1.66.1') {
  console.warn(`Skipping the cssFallback patch for Playwright Core ${version}.`)
} else {
  const path = requireFromPlaywright.resolve('playwright-core/lib/coreBundle')
  const bundle = readFileSync(path, 'utf8')
  const start = bundle.indexOf('function cssFallback(')
  const end = bundle.indexOf('function penalizeScoreForLength(', start)
  const fallback = bundle.slice(start, end)

  // The injected selector generator is stored as a string inside the bundle.
  const original = String.raw`    if (element.id) {\n      const token = makeSelectorForId(element.id);`
  const patched = String.raw`    const id = element.getAttribute(\"id\");\n    if (id) {\n      const token = makeSelectorForId(id);`

  if (start < 0 || end < 0) {
    throw new Error('Could not locate cssFallback in Playwright Core 1.66.1.')
  }
  if (fallback.split(original).length === 2 && !fallback.includes(patched)) {
    writeFileSync(path, bundle.slice(0, start) + fallback.replace(original, patched) + bundle.slice(end))
    console.log('Applied the Playwright Core 1.66.1 cssFallback patch.')
  } else if (fallback.split(patched).length !== 2 || fallback.includes(original)) {
    throw new Error('Unexpected cssFallback code in Playwright Core 1.66.1.')
  }
}
