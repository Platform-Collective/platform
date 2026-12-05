// SPDX-License-Identifier: EPL-2.0

const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const postcss = require('postcss')

const filename = 'packages/theme/styles/components.scss'
const rowSelector = /\.listGrid(?![\w-])/
const lengths = /(?:^|[^\w.-])-?(?:\d*\.)?\d+(?:px|pt|pc|cm|mm|q|in|r?(?:em|ch|ex|ic|lh|cap)|(?:[sld]v|v)(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))\b/i
const colors = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/i
const colorProperty = /(?:^|-)color$|^(?:background|fill|stroke)$/
const colorKeywords = /^(?:inherit|initial|unset|revert(?:-layer)?|transparent|currentcolor|none)$/i

function stripTokenFallbacks (value) {
  let literal = ''
  let start = 0
  let depth = 0
  for (const match of value.matchAll(/\bvar\(|[()]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi)) {
    const [token] = match
    if (depth === 0 && token.toLowerCase() === 'var(') {
      literal += value.slice(start, match.index) + ' '
      depth = 1
    } else if (depth > 0) {
      if (token.endsWith('(')) depth++
      if (token === ')' && --depth === 0) start = match.index + 1
    }
  }
  return literal + (depth === 0 ? value.slice(start) : '')
}

function countFixedDeclarations (styles, addedLines) {
  // PostCSS parses nested rules and preserves line numbers after removing SCSS line comments.
  const source = styles.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/)|(\/\/[^\r\n]*)/g,
    (match, preserved, comment) => comment === undefined ? preserved : ' '.repeat(match.length)
  )
  const scoped = new Set()
  postcss.parse(source).walkRules(rowSelector, (rule) => rule.walkDecls((declaration) => scoped.add(declaration)))

  const findings = []
  for (const declaration of scoped) {
    const { prop, value, source } = declaration
    if (prop.startsWith('--') || prop.startsWith('$')) continue
    const literal = stripTokenFallbacks(value).trim()
    const namedColor = colorProperty.test(prop) && /^[a-z]+$/i.test(literal) && !colorKeywords.test(literal)
    if (!namedColor && !lengths.test(literal) && !colors.test(literal)) continue

    for (let line = source.start.line; line <= source.end.line; line++) {
      if (!addedLines.has(line)) continue
      findings.push({ line, property: prop })
      break
    }
  }
  return findings.sort((a, b) => a.line - b.line)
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
  const findings = countFixedDeclarations(readFileSync(filename, 'utf8'), getAddedLines(diff))

  for (const { line, property } of findings) {
    console.error(`${filename}:${line}: new fixed list row value for ${property}`)
  }
  console.log(`New fixed list row declarations: ${findings.length}`)
  if (findings.length > 0) process.exitCode = 1
}

module.exports = { countFixedDeclarations, getAddedLines }
