export interface ManualTestCase {
  id: string
  title: string
  preconditions: string[]
  steps: { action: string; expectedResult: string }[]
}

const testId = /^TC-(?!000)[0-9]{3}$/
const heading = /^### (TC-[0-9]{3}) — (.+)$/gm
const tableHeader = '| # | Action | Expected Result |'
const tableDivider = '|---|--------|-----------------|'
const preconditionsHeading = '**Preconditions:**'
const stepsHeading = '**Steps:**'

export function parseTestCases(markdown: string) {
  const bomLength = markdown.startsWith('\uFEFF') ? 1 : 0
  const headings = [...markdown.slice(bomLength).matchAll(heading)]
  const ids = new Set<string>()
  const invalidFormat = () => new Error('The file does not follow the manual test case format.')
  if (!headings.length || markdown.slice(bomLength, headings[0].index + bomLength).trim()) throw invalidFormat()

  return headings.map((match, index) => {
    const [, id, title] = match
    const start = match.index + bomLength
    const endOfBlock = headings[index + 1]?.index
    const block = markdown.slice(start, endOfBlock === undefined ? undefined : endOfBlock + bomLength)
      .replace(/(?:\r?\n[ \t]*)+$/, '')
    const [, ...lines] = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    const preconditions: string[] = []
    let stepsStart = 0

    if (lines[0] === preconditionsHeading) {
      stepsStart = lines.indexOf(stepsHeading)
      if (stepsStart < 2) throw invalidFormat()
      for (const line of lines.slice(1, stepsStart)) {
        if (!line.startsWith('- ') || !line.slice(2).trim()) throw invalidFormat()
        preconditions.push(line.slice(2).trim())
      }
    }

    const [stepsLabel, header, divider, ...rows] = lines.slice(stepsStart)
    if (!testId.test(id) || !title.trim() || ids.has(id) || stepsLabel !== stepsHeading ||
      !/^\|\s*#\s*\|\s*Action\s*\|\s*Expected Result\s*\|$/.test(header) ||
      !/^\|\s*-{3,}\s*\|\s*-{3,}\s*\|\s*-{3,}\s*\|$/.test(divider) ||
      !rows.length) {
      throw invalidFormat()
    }
    ids.add(id)

    const steps = rows.map((row, step) => {
      const cells = row.split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'))
      const [before, number, action, expectedResult, after] = cells
      if (cells.length !== 5 || before || after || number !== String(step + 1) || !action || !expectedResult) {
        throw invalidFormat()
      }
      return { action, expectedResult }
    })
    return { test: { id, title: title.trim(), preconditions, steps }, start, end: start + block.length }
  })
}

function singleLine(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && !/[\r\n\0]/.test(value)
}

export function validateTestCase(value: ManualTestCase, stepCount: number) {
  if (typeof value?.id !== 'string' || !testId.test(value.id)) return 'Enter an ID in the format TC-001.'
  if (!singleLine(value.title)) return 'Enter a title on a single line.'
  if (!Array.isArray(value.preconditions) || !value.preconditions.every(singleLine)) {
    return 'Enter each precondition on a separate line.'
  }
  if (!Array.isArray(value.steps) || value.steps.length !== stepCount ||
    !value.steps.every((step) => singleLine(step?.action) && singleLine(step?.expectedResult))) {
    return 'Enter an action and expected result on a single line for every step.'
  }
}

export function formatTestCase(test: ManualTestCase, newline: string) {
  const escapeCell = (text: string) => text.trim().replaceAll('|', '\\|')
  const lines = [`### ${test.id} — ${test.title.trim()}`, '']
  if (test.preconditions.length) {
    lines.push(preconditionsHeading, '', ...test.preconditions.map((condition) => `- ${condition.trim()}`), '')
  }
  lines.push(stepsHeading, '', tableHeader, tableDivider)
  test.steps.forEach(({ action, expectedResult }, index) => {
    lines.push(`| ${index + 1} | ${escapeCell(action)} | ${escapeCell(expectedResult)} |`)
  })
  return lines.join(newline)
}
