// SPDX-License-Identifier: EPL-2.0

const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')

const filename = 'packages/theme/styles/components.scss'
const start = '.listGrid {'
const end = '.listGrid-container {'

function countFixedDeclarations (lines, addedLines) {
  const first = lines.indexOf(start)
  const last = lines.indexOf(end, first + 1)
  if (first === -1 || last === -1) throw new Error('Cannot locate the list row styles')

  const findings = []
  for (let index = first + 1; index < last; index++) {
    if (!addedLines.has(index + 1)) continue
    const declaration = /^\s*([\w-]+):\s+([^;]+);/.exec(lines[index])
    if (declaration == null) continue
    const [, property, originalValue] = declaration
    if (property.startsWith('--')) continue

    // A custom property may provide the old literal as its fallback.
    const value = originalValue.replace(/var\([^()]*\)/g, '')
    const measures = /(?:^|[^\w.-])-?(?:\d*\.)?\d+(?:px|rem|em|ch|vw|vh|dvh|svh|lvh)\b/i
    const colors = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i
    if (measures.test(value) || colors.test(value)) {
      findings.push({ line: index + 1, property })
    }
  }
  return findings
}

function getAddedLines (diff) {
  const addedLines = new Set()
  let line
  for (const text of diff.split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if (hunk != null) {
      line = Number(hunk[1])
    } else if (line !== undefined && text.startsWith('+')) {
      addedLines.add(line++)
    }
  }
  return addedLines
}

if (require.main === module) {
  const base = process.argv[2]
  if (!/^[\da-f]{40}$/i.test(base ?? '')) throw new Error('Pass the full base commit SHA')
  const diff = execFileSync('git', ['diff', '--no-ext-diff', '--unified=0', base, '--', filename], {
    encoding: 'utf8'
  })
  const lines = readFileSync(filename, 'utf8').split('\n')
  const findings = countFixedDeclarations(lines, getAddedLines(diff))

  for (const { line, property } of findings) {
    console.error(`${filename}:${line}: new fixed list row value for ${property}`)
  }
  console.log(`New fixed list row declarations: ${findings.length}`)
  if (findings.length > 0) process.exitCode = 1
}

module.exports = { countFixedDeclarations, getAddedLines }
