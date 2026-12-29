const { join } = require('path')
const { readFileSync, existsSync, mkdirSync, createWriteStream } = require('fs')
const { spawn } = require('child_process')
const { pipeline } = require('stream/promises')

function parseSvelteCheckLog(logContent, succeeded) {
  // Human output includes ANSI colors, even when redirected to a log file.
  // Strip them before looking for "Error:" so failed checks report the errors.
  const lines = logContent.replace(/\x1b\[[0-9;]*m/g, '').split('\n')
  const errors = []
  let currentError = null

  let pline = ''
  for (const line of lines) {
    if (line.includes('Error:')) {
      // Start of a new error
      if (currentError) {
        errors.push(currentError)
      }
      currentError = {
        file: pline,
        message: line.split('Error:')[1].trim()
      }
    } else if (line.includes('====================================')) {
      // End of log, push last error if exists
      if (currentError) {
        errors.push(currentError)
      }
      break
    }
    pline = line
  }

  // Print errors
  if (errors.length === 0 && succeeded) {
    console.log('No errors found')
  }
  errors.forEach((error) => {
    console.log(`File: ${error.file}`)
    console.log(`Message: \x1b[31m ${error.message} \x1b[0m\n`)
  })
}

async function execProcess(cmd, logFile, args, useConsole) {
  console.log('Svelte check...\n')

  if (!existsSync(join(process.cwd(), '.svelte-check'))) {
    mkdirSync(join(process.cwd(), '.svelte-check'))
  }

  // pnpm exposes package binaries as .cmd shims on Windows. child_process.spawn
  // cannot execute those shims directly, so delegate to cmd.exe there.
  const compileOut = spawn(process.platform === 'win32' ? `${cmd}.cmd` : cmd, args, {
    shell: process.platform === 'win32'
  })

  const stdoutFilePath = `.svelte-check/${logFile}.log`
  const stderrFilePath = `.svelte-check/${logFile}-err.log`

  const childResult = new Promise((resolve, reject) => {
    compileOut.once('close', (code, signal) => resolve({ code, signal }))
    compileOut.once('error', (err) => reject(new Error(`Failed to start ${cmd}: ${err.message}`)))
  })
  const [{ code, signal }] = await Promise.all([
    childResult,
    pipeline(compileOut.stdout, createWriteStream(stdoutFilePath)),
    pipeline(compileOut.stderr, createWriteStream(stderrFilePath))
  ])

  if (signal !== null || code === null) {
    console.error(signal === null ? `${cmd} exited without a status code` : `${cmd} terminated by signal ${signal}`)
    console.error(readFileSync(stderrFilePath, 'utf8'))
    return 1
  }

  if (useConsole) {
    parseSvelteCheckLog(readFileSync(stdoutFilePath, 'utf8') + readFileSync(stderrFilePath, 'utf8'), code === 0)
  } else if (code !== 0) {
    parseSvelteCheckLog(readFileSync(stdoutFilePath, 'utf8'), false)
    console.error('\n' + readFileSync(stderrFilePath, 'utf8'))
  }
  return code
}

let args = [] // process.argv.slice(2)
let useConsole = false
for (const a of process.argv.slice(2)) {
  if (a === '--console') {
    useConsole = true
  } else {
    args.push(a)
  }
}
let st = performance.now()
execProcess('svelte-check', 'svelte-check', ['--output', 'human', ...args], useConsole)
  .then((code) => {
    process.exitCode = code
    if (code === 0) {
      console.log('Svelte check time: ', Math.round((performance.now() - st) * 100) / 100)
    }
  })
  .catch((err) => {
    console.error(err.message)
    process.exitCode = 1
  })
