const { join, dirname, relative, extname, basename } = require('path')
const {
  readFileSync,
  writeFileSync,
  existsSync,
  readdirSync,
  lstatSync,
  copyFileSync,
  mkdirSync,
  rmSync,
  current
} = require('fs')
const crypto = require('crypto')
const prettier = require('prettier')
const { ESLint } = require('eslint')
const LEGACY_COMPATIBILITY_RULES = Object.fromEntries(
  require('../profiles/legacy-compatibility-rules.json').map((rule) => [rule, 'off'])
)
const LEGACY_FORMATTING_PLUGIN = {
  rules: {
    'space-before-generic-function-paren': {
      meta: {
        type: 'layout',
        fixable: 'whitespace',
        schema: [],
        messages: {
          missingSpace: 'Missing space before generic function parentheses.'
        }
      },
      create (context) {
        const sourceCode = context.sourceCode
        const checkFunction = (node) => {
          if (node.typeParameters == null) return

          const leftToken = sourceCode.getLastToken(node.typeParameters)
          const rightToken = sourceCode.getTokenAfter(leftToken)
          if (rightToken == null || rightToken.value !== '(' || sourceCode.isSpaceBetween(leftToken, rightToken)) return

          context.report({
            node,
            loc: rightToken.loc,
            messageId: 'missingSpace',
            fix: (fixer) => fixer.insertTextAfter(leftToken, ' ')
          })
        }

        return {
          ArrowFunctionExpression: checkFunction,
          FunctionDeclaration: checkFunction,
          FunctionExpression: checkFunction
        }
      }
    }
  }
}

let pluginSvelte
try {
  pluginSvelte = require('prettier-plugin-svelte')
} catch (e) {
  console.warn('prettier-plugin-svelte not available')
}

async function loadEslintConfig() {
  const [{ default: love }, { default: stylistic }, svelte, secureCoding, { default: tsParser }, svelteParser] = await Promise.all([
    import('eslint-config-love'),
    import('@stylistic/eslint-plugin'),
    import('eslint-plugin-svelte'),
    import('eslint-plugin-secure-coding'),
    import('@typescript-eslint/parser'),
    import('svelte-eslint-parser')
  ])

  return [
    {
      ignores: [
        '**/*.json',
        '**/node_modules/**',
        '**/.eslintrc.js',
        '**/eslint.config.mjs',
        '**/dist/**',
        '**/lib/**',
        '**/types/**',
        '**/.build/**'
      ]
    },
    secureCoding.configs.recommended,
    {
      ...love,
      files: ['**/*.{js,cjs,mjs,ts,cts,mts}'],
      languageOptions: {
        ...love.languageOptions,
        parserOptions: {
          ...love.languageOptions?.parserOptions,
          projectService: true,
          tsconfigRootDir: process.cwd(),
          // Shared project service must know .svelte from the first file, otherwise linting is much slower
          extraFileExtensions: ['.svelte']
        }
      },
      plugins: {
        ...love.plugins,
        '@stylistic': stylistic,
        'legacy-formatting': LEGACY_FORMATTING_PLUGIN
      },
      rules: {
        ...love.rules,
        ...LEGACY_COMPATIBILITY_RULES,
        '@typescript-eslint/array-type': 'off',
        '@typescript-eslint/promise-function-async': 'off',
        '@typescript-eslint/consistent-type-imports': 'off',
        'space-before-function-paren': ['error', 'always'],
        'legacy-formatting/space-before-generic-function-paren': 'error',
        '@stylistic/member-delimiter-style': [
          'error',
          {
            multiline: { delimiter: 'none' },
            singleline: { delimiter: 'comma', requireLast: false }
          }
        ],
        '@stylistic/type-annotation-spacing': 'error'
      }
    },
    {
      linterOptions: {
        reportUnusedDisableDirectives: 'off'
      }
    },
    ...svelte.configs.base,
    {
      files: ['**/*.svelte'],
      plugins: {
        ...love.plugins,
        '@stylistic': stylistic,
        'legacy-formatting': LEGACY_FORMATTING_PLUGIN
      },
      languageOptions: {
        parser: svelteParser,
        parserOptions: {
          extraFileExtensions: ['.svelte'],
          parser: tsParser,
          projectService: true,
          tsconfigRootDir: process.cwd()
        }
      },
      rules: {
        '@typescript-eslint/array-type': 'off',
        '@typescript-eslint/promise-function-async': 'off',
        '@typescript-eslint/consistent-type-imports': 'off',
        'legacy-formatting/space-before-generic-function-paren': 'error',
        '@stylistic/member-delimiter-style': [
          'error',
          {
            multiline: { delimiter: 'none' },
            singleline: { delimiter: 'comma', requireLast: false }
          }
        ],
        '@stylistic/type-annotation-spacing': 'error',
        'svelte/no-at-html-tags': 'error'
      }
    }
  ]
}

if (!existsSync('.format')) {
  mkdirSync('.format', { recursive: true })
}

let hash = {}

if (existsSync('.format/format.json')) {
  hash = JSON.parse(readFileSync('.format/format.json').toString())
}

let filesToCheck = []
let allFiles = []
let formattingConfigurationChanged = false

let newHash = {}

function calcFileHash(sourceFile, msg, addCheck) {
  const hasher = crypto.createHash('md5')
  hasher.update(readFileSync(sourceFile))
  let digest = hasher.digest('hex')
  if (hash[sourceFile] !== digest) {
    if (addCheck) {
      filesToCheck.push(sourceFile)
    } else {
      formattingConfigurationChanged = true
    }
    console.log(msg, relative(process.cwd(), sourceFile))
  }
  newHash[sourceFile] = digest
  if (addCheck) {
    allFiles.push(sourceFile)
  }
}

function calcHash(source, msg, addCheck) {
  const files = readdirSync(source)
  for (const f of files) {
    const sourceFile = join(source, f)

    if (lstatSync(sourceFile).isDirectory()) {
      calcHash(sourceFile, msg, addCheck)
    } else {
      let ext = basename(sourceFile)
      if (!ext.endsWith('.ts') && !ext.endsWith('.js') && !ext.endsWith('.svelte')) {
        continue
      }
      if (sourceFile.endsWith('.d.ts')) {
        // Skip declaration files
        continue
      }
      calcFileHash(sourceFile, msg, addCheck)
    }
  }
}

for (const v of process.argv.slice(2)) {
  if (existsSync(v)) {
    console.info('checking:', join(process.cwd(), v))
    calcHash(join(process.cwd(), v), 'changed', true)
  }
}

// Add package.json, ESLint configs and node_modules/@hcengineering/platform-rig/ as hash roots.
for (const f of ['package.json', '.eslintrc.js', 'eslint.config.mjs']) {
  const fFile = join(process.cwd(), f)
  if (existsSync(fFile)) {
    calcFileHash(fFile, 'changed', false)
  }
}

const rigPackage = 'node_modules/@hcengineering/platform-rig/'
if (existsSync(rigPackage)) {
  calcHash(join(process.cwd(), rigPackage), 'changed', false)
}

if (formattingConfigurationChanged) {
  console.log('format configuration changed')
  filesToCheck = allFiles
}

if (process.argv.includes('-f') || process.argv.includes('--force')) {
  console.log('force checking')
  filesToCheck = allFiles
}

// A pass runs Prettier and then ESLint over the whole selection. ESLint fixes can make the output
// relevant for Prettier again, so passes repeat until one leaves every file unchanged.
const MAX_FORMAT_PASSES = 3

if (filesToCheck.length > 0) {
  ;(async () => {
    try {
      const prettierLog = []
      const prettierErrors = []
      let printedEntries = 0
      let eslintFailed = false
      let stable = false
      let changedFiles = []

      for (let pass = 1; pass <= MAX_FORMAT_PASSES; pass++) {
        // The digests of the selection at the beginning and at the end tell whether the pass changed a file.
        const before = filesToCheck.map((file) => crypto.createHash('md5').update(readFileSync(file)).digest('hex'))

        console.info(`running prettier ${filesToCheck.length}`)

        // Run Prettier
        for (const file of filesToCheck) {
          try {
            let options = await prettier.resolveConfig(file)
            const fileInfo = await prettier.getFileInfo(file)

            if (!fileInfo.ignored) {
              const input = readFileSync(file, 'utf8')

              // Build prettier options - remove plugins from config to avoid resolution issues
              const prettierOptions = {
                ...(options || {}),
                filepath: file,
                plugins: [] // Clear any plugins from config
              }

              // Add svelte plugin directly if available and file is .svelte
              if (pluginSvelte && file.endsWith('.svelte')) {
                prettierOptions.plugins = [pluginSvelte]
                prettierOptions.parser = 'svelte'
              }

              const formatted = await prettier.format(input, prettierOptions)

              if (input !== formatted) {
                writeFileSync(file, formatted, 'utf8')
                prettierLog.push(`Formatted: ${relative(process.cwd(), file)}`)
              }
            }
          } catch (error) {
            prettierErrors.push(`Error formatting ${file}: ${error.message}`)
          }
        }

        const prettierLogData = prettierLog.join('\n')
        const prettierErrData = prettierErrors.join('\n')

        if (prettierLogData) {
          writeFileSync('.format/prettier.log', prettierLogData)
        }

        // The log file collects every pass, the console shows the entries of the current one.
        if (prettierLog.length > printedEntries) {
          console.info(prettierLog.slice(printedEntries).join('\n'))
          printedEntries = prettierLog.length
        }

        if (prettierErrData) {
          writeFileSync('.format/prettier.err', prettierErrData)
          console.error(prettierErrData)
        }

        console.log(`running eslint ${filesToCheck.length}`)

        // Run ESLint
        const eslint = new ESLint({
          fix: true,
          overrideConfigFile: true,
          overrideConfig: await loadEslintConfig()
        })
        const results = await eslint.lintFiles(filesToCheck)
        await ESLint.outputFixes(results)

        const formatter = await eslint.loadFormatter('stylish')
        const resultText = formatter.format(results)

        writeFileSync('.format/eslint.log', resultText)

        // Check for errors
        const hasErrors = results.some((result) => result.errorCount > 0)
        const hasWarnings = results.some((result) => result.warningCount > 0)

        if (resultText) {
          if (hasErrors) {
            console.error(resultText)
          } else {
            console.info(resultText)
          }
        }

        eslintFailed = eslintFailed || hasErrors
        const after = filesToCheck.map((file) => crypto.createHash('md5').update(readFileSync(file)).digest('hex'))
        changedFiles = filesToCheck.filter((file, index) => before[index] !== after[index])

        // The errors of a pass stay visible, nothing runs after it.
        if (eslintFailed || prettierErrors.length > 0) {
          break
        }

        if (changedFiles.length === 0) {
          stable = true
          break
        }

        if (pass < MAX_FORMAT_PASSES) {
          console.info(
            `formatting changed ${changedFiles.length} file(s), running pass ${pass + 1} of ${MAX_FORMAT_PASSES}`
          )
        }
      }

      const prettierFailed = prettierErrors.length > 0

      if (prettierFailed || eslintFailed) {
        console.info('prettier or eslint failed')
        // Make file empty, to prevent false passing if called without -f or --force.
        writeFileSync('.format/format.json', JSON.stringify({}, undefined, 2))
        process.exit(1)
      }

      if (!stable) {
        const names = changedFiles.map((file) => relative(process.cwd(), file)).join(', ')
        console.error(`Formatting did not settle in ${MAX_FORMAT_PASSES} passes, still changed: ${names}`)
        // No settled result, so leave no usable cache behind.
        writeFileSync('.format/format.json', JSON.stringify({}, undefined, 2))
        process.exit(1)
      }

      hash = newHash
      for (const v of process.argv.slice(2)) {
        if (existsSync(v)) {
          calcHash(join(process.cwd(), v), 'updated')
        }
      }
      writeFileSync('.format/format.json', JSON.stringify(newHash, undefined, 2))

      console.info('Formatting completed successfully.')
      process.exit(0)
    } catch (error) {
      console.error('Formatting failed:', error)
      writeFileSync('.format/format.json', JSON.stringify({}, undefined, 2))
      process.exit(1)
    }
  })()
} else {
  console.info('No changes detected.')
  process.exit(0)
}
