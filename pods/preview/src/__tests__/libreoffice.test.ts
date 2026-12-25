//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { MeasureMetricsContext } from '@hcengineering/core'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import { docToPdf, firstPageConvertTo, LibreOfficeTimeoutError } from '../utils/libreoffice'

// The real binary is replaced with a shell script, everything else (spawn, process groups, signals) is real
let mockCommand = 'libreoffice'

jest.mock('child_process', () => {
  const actual = jest.requireActual('child_process')
  return {
    ...actual,
    spawn: (_cmd: string, args: string[], options: any) => actual.spawn(mockCommand, args, options)
  }
})

// Creates the pdf next to the source document, as "--convert-to pdf" does
// eslint-disable-next-line no-template-curly-in-string
const CONVERT = 'for last; do :; done\n: > "${last%.*}.pdf"\n'

function isAlive (pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitFor (condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('condition was not met in time')
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

// Long enough for the fake script to start even on a busy machine: the conversion
// is killed on timeout, and tests inspect what the script has written before that
const HANG_TIMEOUT_MS = 2000

describe('docToPdf', () => {
  jest.setTimeout(20000)

  const ctx = new MeasureMetricsContext('test', {})
  let dir: string
  let docFile: string
  let pdfFile: string
  let argsFile: string
  let pidFile: string
  const spawned: number[] = []

  function fakeLibreOffice (body: string): void {
    const script = join(dir, 'libreoffice.sh')
    writeFileSync(script, `#!/bin/sh\necho "$@" >> "${argsFile}"\n${body}`)
    chmodSync(script, 0o755)
    mockCommand = script
  }

  function readPid (): number {
    const pid = parseInt(readFileSync(pidFile, 'utf8').trim())
    expect(Number.isInteger(pid)).toBe(true)
    spawned.push(pid)
    return pid
  }

  function profileDir (): string {
    const match = /-env:UserInstallation=file:\/\/(\S+)/.exec(readFileSync(argsFile, 'utf8'))
    if (match === null) {
      throw new Error('profile dir argument not found')
    }
    return match[1]
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'libreoffice-test-'))
    docFile = join(dir, 'document.xlsx')
    pdfFile = join(dir, 'document.pdf')
    argsFile = join(dir, 'args')
    pidFile = join(dir, 'pid')
    writeFileSync(docFile, 'test')
  })

  afterEach(() => {
    for (const pid of spawned.splice(0)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // already exited
      }
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('should return path to the converted pdf', async () => {
    fakeLibreOffice(CONVERT)

    await expect(docToPdf(ctx, docFile)).resolves.toBe(pdfFile)

    const args = readFileSync(argsFile, 'utf8')
    expect(args).toContain('--headless')
    expect(args).toContain(`--convert-to pdf --outdir ${dir} ${docFile}`)
  })

  it('should remove profile dir after successful conversion', async () => {
    fakeLibreOffice(CONVERT)

    await docToPdf(ctx, docFile)

    expect(existsSync(profileDir())).toBe(false)
  })

  it('should reject when LibreOffice exits with non-zero code', async () => {
    fakeLibreOffice('echo "source file could not be loaded" >&2\nexit 77\n')

    await expect(docToPdf(ctx, docFile)).rejects.toThrow('LibreOffice exited with code 77')
    expect(existsSync(profileDir())).toBe(false)
  })

  it('should reject when pdf file was not created', async () => {
    fakeLibreOffice('exit 0\n')

    await expect(docToPdf(ctx, docFile)).rejects.toThrow('Failed to create PDF')
  })

  it('should reject when LibreOffice cannot be started', async () => {
    mockCommand = join(dir, 'does-not-exist')

    await expect(docToPdf(ctx, docFile)).rejects.toThrow('Failed to start LibreOffice')
  })

  it('should not fail on large output', async () => {
    fakeLibreOffice(`i=0\nwhile [ $i -lt 3000 ]; do echo "${'x'.repeat(100)}"; i=$((i+1)); done\n${CONVERT}`)

    await expect(docToPdf(ctx, docFile)).resolves.toBe(pdfFile)
  })

  it('should reject with timeout error when conversion hangs', async () => {
    fakeLibreOffice('sleep 30\n')

    const started = Date.now()
    await expect(docToPdf(ctx, docFile, { timeoutMs: HANG_TIMEOUT_MS })).rejects.toBeInstanceOf(LibreOfficeTimeoutError)

    expect(Date.now() - started).toBeLessThan(HANG_TIMEOUT_MS + 5000)
    expect(existsSync(profileDir())).toBe(false)
  })

  it('should kill child processes of the hung LibreOffice', async () => {
    // the wrapper script starts the actual binary as a child process, like libreoffice starts soffice.bin
    fakeLibreOffice(`sleep 30 &\necho $! > "${pidFile}"\nwait\n`)

    await expect(docToPdf(ctx, docFile, { timeoutMs: HANG_TIMEOUT_MS })).rejects.toBeInstanceOf(LibreOfficeTimeoutError)

    const pid = readPid()
    await waitFor(() => !isAlive(pid))
  })

  it('should reject on timeout even when a descendant escapes the process group', async () => {
    // the descendant runs in its own process group and keeps stdout/stderr open, so 'close' is never emitted
    const escape = `require('child_process').spawn('sleep', ['30'], { detached: true, stdio: 'inherit' }).pid`
    fakeLibreOffice(`"${process.execPath}" -e "console.log(${escape})" > "${pidFile}"\nsleep 30\n`)

    const started = Date.now()
    await expect(docToPdf(ctx, docFile, { timeoutMs: HANG_TIMEOUT_MS })).rejects.toBeInstanceOf(LibreOfficeTimeoutError)

    expect(Date.now() - started).toBeLessThan(HANG_TIMEOUT_MS + 5000)
    readPid() // registered for cleanup
  })

  it('should not time out when conversion completes in time', async () => {
    fakeLibreOffice(`sleep 0.2\n${CONVERT}`)

    await expect(docToPdf(ctx, docFile, { timeoutMs: 5000 })).resolves.toBe(pdfFile)
  })

  describe('first page only', () => {
    const FIRST_PAGE = 'pdf:calc_pdf_Export:{"PageRange":{"type":"string","value":"1"}}'

    function runs (): string[] {
      return readFileSync(argsFile, 'utf8').trim().split('\n')
    }

    it('should export only the first page', async () => {
      fakeLibreOffice(CONVERT)

      await expect(docToPdf(ctx, docFile, { firstPageOnly: true })).resolves.toBe(pdfFile)

      expect(runs()).toHaveLength(1)
      expect(runs()[0]).toContain(`--convert-to ${FIRST_PAGE} --outdir`)
    })

    it('should convert the whole document by default', async () => {
      fakeLibreOffice(CONVERT)

      await docToPdf(ctx, docFile)

      expect(runs()[0]).toContain('--convert-to pdf --outdir')
    })

    it('should convert the whole document when its kind is not known', async () => {
      const textFile = join(dir, 'document.yaml')
      writeFileSync(textFile, 'test')
      fakeLibreOffice(CONVERT)

      await docToPdf(ctx, textFile, { firstPageOnly: true })

      expect(runs()[0]).toContain('--convert-to pdf --outdir')
    })

    it('should fall back to the whole document when first page export fails', async () => {
      // behaves like LibreOffice that does not support export filter options
      fakeLibreOffice(`case "$*" in *PageRange*) exit 1;; esac\n${CONVERT}`)

      await expect(docToPdf(ctx, docFile, { firstPageOnly: true })).resolves.toBe(pdfFile)

      expect(runs()).toHaveLength(2)
      expect(runs()[0]).toContain(FIRST_PAGE)
      expect(runs()[1]).toContain('--convert-to pdf --outdir')
    })

    it('should fall back when first page export does not produce pdf', async () => {
      fakeLibreOffice(`case "$*" in *PageRange*) exit 0;; esac\n${CONVERT}`)

      await expect(docToPdf(ctx, docFile, { firstPageOnly: true })).resolves.toBe(pdfFile)
      expect(runs()).toHaveLength(2)
    })

    it('should not retry when first page export times out', async () => {
      fakeLibreOffice('sleep 30\n')

      await expect(docToPdf(ctx, docFile, { firstPageOnly: true, timeoutMs: HANG_TIMEOUT_MS })).rejects.toBeInstanceOf(
        LibreOfficeTimeoutError
      )
      expect(runs()).toHaveLength(1)
    })

    it.each([
      ['a.docx', 'writer_pdf_Export'],
      ['a.DOC', 'writer_pdf_Export'],
      ['a.odt', 'writer_pdf_Export'],
      ['a.rtf', 'writer_pdf_Export'],
      ['a.xlsx', 'calc_pdf_Export'],
      ['a.xls', 'calc_pdf_Export'],
      ['a.ods', 'calc_pdf_Export'],
      ['a.pptx', 'impress_pdf_Export'],
      ['a.ppt', 'impress_pdf_Export'],
      ['a.odp', 'impress_pdf_Export']
    ])('should use matching export filter for %s', (file, filter) => {
      expect(firstPageConvertTo(file)).toBe(`pdf:${filter}:{"PageRange":{"type":"string","value":"1"}}`)
    })

    it.each(['a.json', 'a.yaml', 'a.csv', 'a.html', 'a'])('should not limit pages for %s', (file) => {
      expect(firstPageConvertTo(file)).toBeUndefined()
    })
  })
})
