// SPDX-License-Identifier: EPL-2.0

const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const postcss = require('postcss')

const filename = 'packages/theme/styles/components.scss'
const rowSelector = /\.listGrid(?![\w-])/
const lengths = /(?:^|[^\w.-])-?(?:\d*\.)?\d+(?:e[+-]?\d+)?(?:px|pt|pc|cm|mm|q|in|r?(?:em|ch|ex|ic|lh|cap)|(?:[sld]v|v)(?:w|h|i|b|min|max)|cq(?:w|h|i|b|min|max))\b/i
const colors = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/i
const colorProperty = /(?:^|-)color$|^(?:background(?:-image)?|border(?:-(?:top|right|bottom|left|(?:block|inline)(?:-start|-end)?))?|outline|fill|stroke|(?:box|text)-shadow)$/i
// CSS named colours are fixed values. System colours, currentColor and transparent are contextual.
const namedColors = new Set(`
  aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood
  cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray
  darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen
  darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue
  firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew
  hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan
  lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray
  lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid
  mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream
  mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise
  palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown
  salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan
  teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen
`.trim().split(/\s+/))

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
    const literal = stripTokenFallbacks(value).replace(/url\([^)]*\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gi, '')
    const words = literal.toLowerCase().split(/[^\w-]+/)
    const hasColor = colors.test(literal) || (colorProperty.test(prop) && words.some((word) => namedColors.has(word)))
    if (!hasColor && !lengths.test(literal)) continue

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
