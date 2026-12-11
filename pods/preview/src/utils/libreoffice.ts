//
// Copyright © 2025 Hardcore Engineering Inc.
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

import { type MeasureContext } from '@hcengineering/core'

import { type ChildProcess, spawn } from 'child_process'
import { access, mkdtemp, rm } from 'fs/promises'
import { dirname, extname, join } from 'path'
import { tmpdir } from 'os'

import { replaceExt } from './utils'

const DEFAULT_TIMEOUT_MS = 60 * 1000
const MAX_OUTPUT_LENGTH = 64 * 1024

export interface DocToPdfOptions {
  // Maximum time the conversion may take before LibreOffice is killed
  timeoutMs?: number
  // Export only the first page instead of the whole document, enough for a preview
  firstPageOnly?: boolean
}

// PDF export filters by document kind. Others are converted as a whole,
// since the document kind (and so the filter name) is not known in advance.
const pdfExportFilters: Record<string, string> = {
  '.doc': 'writer_pdf_Export',
  '.docx': 'writer_pdf_Export',
  '.odt': 'writer_pdf_Export',
  '.rtf': 'writer_pdf_Export',
  '.xls': 'calc_pdf_Export',
  '.xlsx': 'calc_pdf_Export',
  '.ods': 'calc_pdf_Export',
  '.ppt': 'impress_pdf_Export',
  '.pptx': 'impress_pdf_Export',
  '.odp': 'impress_pdf_Export'
}

const FIRST_PAGE_FILTER_OPTIONS = JSON.stringify({ PageRange: { type: 'string', value: '1' } })

/**
 * Returns --convert-to argument that makes LibreOffice export the first page only (requires LibreOffice 7.4+),
 * so that it does not have to lay out and render thousands of pages for a preview.
 */
export function firstPageConvertTo (docFile: string): string | undefined {
  const filter = pdfExportFilters[extname(docFile).toLowerCase()]
  return filter !== undefined ? `pdf:${filter}:${FIRST_PAGE_FILTER_OPTIONS}` : undefined
}

export class LibreOfficeTimeoutError extends Error {
  constructor (timeoutMs: number) {
    super(`LibreOffice timed out after ${timeoutMs} ms`)
    this.name = 'LibreOfficeTimeoutError'
  }
}

function appendOutput (current: string, data: Buffer | string): string {
  if (current.length >= MAX_OUTPUT_LENGTH) {
    return current
  }
  return (current + data.toString()).slice(0, MAX_OUTPUT_LENGTH)
}

// Conversions in progress, killed on process exit since they run in their own process groups
const running = new Set<ChildProcess>()

process.once('exit', () => {
  for (const proc of running) {
    killProcessGroup(proc)
  }
})

// LibreOffice is started via a wrapper script that spawns soffice.bin,
// so the whole process group has to be killed, not only the direct child.
function killProcessGroup (proc: ChildProcess): void {
  if (proc.pid === undefined) {
    return
  }
  try {
    process.kill(-proc.pid, 'SIGKILL')
  } catch {
    try {
      proc.kill('SIGKILL')
    } catch {
      // process already exited
    }
  }
}

export async function docToPdf (ctx: MeasureContext, docFile: string, options: DocToPdfOptions = {}): Promise<string> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const pdfFile = replaceExt(docFile, '.pdf')

  const firstPage = options.firstPageOnly === true ? firstPageConvertTo(docFile) : undefined
  if (firstPage !== undefined) {
    try {
      await convert(ctx, docFile, pdfFile, firstPage, timeoutMs)
      return pdfFile
    } catch (err: any) {
      // A hung conversion will not get better, while failures may be caused
      // by filter options not supported by the installed LibreOffice version
      if (err instanceof LibreOfficeTimeoutError) {
        throw err
      }
      ctx.warn('LibreOffice first page export failed, converting the whole document', { docFile, error: err.message })
      await rm(pdfFile, { force: true })
    }
  }

  await convert(ctx, docFile, pdfFile, 'pdf', timeoutMs)
  return pdfFile
}

async function convert (
  ctx: MeasureContext,
  docFile: string,
  pdfFile: string,
  convertTo: string,
  timeoutMs: number
): Promise<void> {
  const pdfDir = dirname(docFile)

  const profileDir = await ctx.with('mkdtemp', {}, () => {
    return mkdtemp(join(tmpdir(), 'libreoffice-'))
  })

  try {
    const proc = spawn(
      'libreoffice',
      [
        '--headless',
        '--nologo',
        '--nodefault',
        '--nolockcheck',
        '--norestore',
        `-env:UserInstallation=file://${profileDir}`,
        '--convert-to',
        convertTo,
        '--outdir',
        pdfDir,
        docFile
      ],
      {
        // run in a separate process group so it can be killed as a whole
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          SAL_DISABLE_JAVA: '1',
          HOME: process.env.HOME ?? profileDir
        }
      }
    )

    running.add(proc)
    proc.once('close', () => running.delete(proc))
    proc.once('error', () => running.delete(proc))

    ctx.info('starting LibreOffice', { cmd: proc.spawnfile, args: proc.spawnargs, docFile, pdfFile, timeoutMs })
    const startTime = Date.now()

    await new Promise<void>((resolve, reject) => {
      let stdout = ''
      let stderr = ''
      let settled = false

      // Do not wait for 'close' on timeout: it is not emitted while any surviving
      // descendant keeps the output pipes open, which would block the caller forever.
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        ctx.error('LibreOffice failed', {
          reason: 'timeout',
          pid: proc.pid,
          timeoutMs,
          stdout,
          stderr,
          docFile,
          pdfFile
        })
        killProcessGroup(proc)
        proc.stdout?.destroy()
        proc.stderr?.destroy()
        running.delete(proc)
        reject(new LibreOfficeTimeoutError(timeoutMs))
      }, timeoutMs)

      proc.stdout?.on('data', (data) => {
        stdout = appendOutput(stdout, data)
      })

      proc.stderr?.on('data', (data) => {
        stderr = appendOutput(stderr, data)
      })

      proc.on('close', (code, signal) => {
        clearTimeout(timer)
        if (settled) return
        settled = true
        const duration = Date.now() - startTime
        if (code !== 0) {
          ctx.error('LibreOffice failed', { code, signal, duration, stdout, stderr, docFile, pdfFile })
          reject(new Error(`LibreOffice exited with code ${code} (signal ${signal})`))
        } else {
          ctx.info('LibreOffice finished', { duration, docFile })
          resolve()
        }
      })

      proc.on('error', (err) => {
        clearTimeout(timer)
        if (settled) return
        settled = true
        killProcessGroup(proc)
        ctx.error('LibreOffice failed', { error: err.message, stdout, stderr, docFile, pdfFile })
        reject(new Error(`Failed to start LibreOffice: ${err.message}`))
      })
    })
  } finally {
    try {
      await rm(profileDir, { recursive: true, force: true })
    } catch (err: any) {
      ctx.warn('failed to remove LibreOffice profile dir', { profileDir, error: err.message })
    }
  }

  try {
    await access(pdfFile)
  } catch (err: any) {
    throw new Error(`Failed to create PDF: ${err.message}`)
  }
}
