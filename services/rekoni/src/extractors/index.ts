import {} from 'mime-types'
import { docExtractor } from './doc'
import { docxExtractor } from './docx'
import { htmlExtractor } from './html'
import { msgExtractor } from './msg'
import { pdfExtractor } from './pdf'
import { rtfExtractor } from './rtf'
import { DocumentExtractor } from './types'
import { MeasureContext } from '@hcengineering/core'
export type * from './types'

const extractors: Record<string, DocumentExtractor> = {
  msg: msgExtractor,
  pdf: pdfExtractor,
  rtf: rtfExtractor,
  html: htmlExtractor,
  doc: docExtractor,
  docx: docxExtractor
}

export async function extract (
  ctx: MeasureContext,
  fileName: string,
  type: string | false,
  data: Buffer
): Promise<{ matched: boolean, content: string, error?: any, code?: string }> {
  if (type === false) {
    return { matched: true, content: '', error: new Error('Unknown file type') }
  }

  ctx.info('extracting text ', { fileName, type })

  for (const ex of Object.entries(extractors)) {
    if (await ex[1].isMatch(fileName, type, data)) {
      try {
        const content = await ex[1].extract(fileName, type, data)
        return { matched: true, content }
      } catch (err: any) {
        ctx.error('extract error', { err })
        return { matched: true, content: '', error: err, code: ex[1] === msgExtractor ? 'INVALID_DOCUMENT' : undefined }
      }
    }
  }

  return { matched: false, content: '' }
}
