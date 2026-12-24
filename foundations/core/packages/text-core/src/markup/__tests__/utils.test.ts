import {
  getImagePreviewType,
  hashAttrs,
  isEmptyMarkup,
  isFileId,
  isWorkspaceFileId,
  jsonToMarkup,
  markupToText,
  stripHash,
  stripTags
} from '../utils'
import { MarkupNodeType } from '../model'
import { nodeDoc, nodeGif, nodeParagraph, nodeText } from '../dsl'

describe('hashAttrs', () => {
  it('should return a hash of length 8', () => {
    const attrs = { a: 1 }
    const hash = hashAttrs(attrs)
    expect(hash.length).toEqual(8)
  })
  it('should return the same hash for the same attrs', () => {
    const attrs = { a: 1, b: 2 }
    const hash1 = hashAttrs(attrs)
    const hash2 = hashAttrs(attrs)
    expect(hash1).toEqual(hash2)
  })

  it('should return different hashes for different attrs', () => {
    const attrs1 = { a: 1, b: 2 }
    const attrs2 = { a: 1, b: 3 }
    const hash1 = hashAttrs(attrs1)
    const hash2 = hashAttrs(attrs2)
    expect(hash1).not.toEqual(hash2)
  })
})

describe('stripHash', () => {
  it('should return the name without the hash', () => {
    const name = 'bold--c0decafe'
    const result = stripHash(name)
    expect(result).toEqual('bold')
  })

  it('should return the original name if no hash is present', () => {
    const name = 'bold'
    const result = stripHash(name)
    expect(result).toEqual(name)
  })

  it('should return the original name if the hash is not 8 characters long', () => {
    const name = 'bold--1234567'
    const result = stripHash(name)
    expect(result).toEqual(name)
  })

  it('should return the original name if the hash is not a valid base64 string', () => {
    const name = 'bold--invalid!'
    const result = stripHash(name)
    expect(result).toEqual(name)
  })
})

describe('isEmptyMarkup with a gif node', () => {
  // the enum entry must exist, or every serializer case for gif is unreachable.
  it('should define MarkupNodeType.gif', () => {
    expect(MarkupNodeType.gif).toBe('gif')
  })

  // a gif-only message must not read as empty, or the composer's send button never
  // enables (ReferenceInput.svelte binds canSubmit to !isEmptyMarkup). emoji is already on
  // the nonEmptyNodes allowlist for exactly this reason.
  it('should not report a document containing only a gif as empty', () => {
    const doc = nodeDoc(nodeParagraph(nodeGif({ 'file-id': 'blob-1', width: 320, height: 240 })))
    expect(isEmptyMarkup(jsonToMarkup(doc))).toBe(false)
  })

  it('should still report a document with an empty paragraph as empty', () => {
    expect(isEmptyMarkup(jsonToMarkup(nodeDoc(nodeParagraph())))).toBe(true)
  })

  it('should still report a document with text as not empty', () => {
    expect(isEmptyMarkup(jsonToMarkup(nodeDoc(nodeParagraph(nodeText('hi')))))).toBe(false)
  })

  it('should report undefined and the empty string as empty', () => {
    expect(isEmptyMarkup(undefined)).toBe(true)
    expect(isEmptyMarkup('')).toBe(true)
  })
})

describe('line breaks in plain text', () => {
  const lineBreak = { type: MarkupNodeType.hard_break }
  const markup = jsonToMarkup(
    nodeDoc(nodeParagraph(nodeText('first'), lineBreak, nodeText('second')), nodeParagraph(nodeText('third')))
  )

  it('keeps lines apart in markupToText', () => {
    expect(markupToText(markup)).toBe('first\nsecond\n\nthird')
  })

  it('separates lines with one space in stripTags', () => {
    expect(stripTags(markup)).toBe('first second third')
    expect(stripTags(markup, 8)).toBe('first se…')
  })

  it('adds no extra space around repeated, leading and trailing breaks', () => {
    const breaks = jsonToMarkup(
      nodeDoc(nodeParagraph(lineBreak, nodeText('first'), lineBreak, lineBreak, nodeText('second'), lineBreak))
    )
    expect(stripTags(breaks)).toBe('first second')
    expect(markupToText(breaks)).toBe('first\n\nsecond')
  })
})

describe('isFileId', () => {
  it('accepts any non-empty string', () => {
    expect(isFileId('6578a1b2c3d4e5f6a7b8c9d0')).toBe(true)
    expect(isFileId('https://images.example/image.png')).toBe(true)
  })

  it.each(['', null, undefined, 42, false])('rejects %j', (value) => {
    expect(isFileId(value)).toBe(false)
  })
})

describe('isWorkspaceFileId', () => {
  it('accepts stored file IDs', () => {
    expect(isWorkspaceFileId('6f1e0c3a-1b2c-4d5e-8f90-1234567890ab')).toBe(true)
    expect(isWorkspaceFileId('folder/image +.png')).toBe(true)
    expect(isWorkspaceFileId('65f1a0b2c3d4e5f6a7b8c9d0')).toBe(true)
    expect(isWorkspaceFileId('image.v2.png')).toBe(true)
    expect(isWorkspaceFileId('folder/my image+1.png')).toBe(true)
    expect(isWorkspaceFileId('folder/image%20name.png')).toBe(true)
    expect(isWorkspaceFileId('50%25.png')).toBe(true)
    expect(isWorkspaceFileId('..a/b..')).toBe(true)
    expect(isWorkspaceFileId('folder/\ud83d\ude00.png')).toBe(true)
  })

  it.each([
    ' ',
    '   ',
    '\t',
    '.',
    '..',
    '../x',
    'a/../b',
    'a/./b',
    'a//b',
    'a/',
    ' x',
    'x ',
    'a\\b',
    'x\u0000',
    'javascript:x',
    'javascript://x',
    'data:,x',
    'blob:abc',
    'a/%2e%2e/%2e%2e/x',
    '%2E%2E/x',
    'a/.%2e/x',
    'a/%2e/x',
    'a%2f..%2fb',
    'a%5cb',
    'x?y',
    'x#y',
    '%zz',
    'a/%',
    'x\ud83d',
    'x\ud83dy',
    '\ude00x',
    'x\ude00\ud83d'
  ])('rejects the address-like value %p', (value) => {
    expect(isWorkspaceFileId(value)).toBe(false)
  })

  it.each([
    undefined,
    null,
    '',
    42,
    'https://other.example/x',
    'blob:https://other.example/x',
    '//other.example/x',
    '/files/x',
    '\\\\other.example\\x'
  ])('rejects %p', (value) => {
    expect(isWorkspaceFileId(value)).toBe(false)
  })
})

describe('getImagePreviewType', () => {
  it('keeps image types', () => {
    expect(getImagePreviewType('image/png')).toBe('image/png')
    expect(getImagePreviewType('IMAGE/HEIC')).toBe('image/heic')
  })

  it.each([undefined, null, '', 'application/octet-stream', 'video/mp4', ' image/png'])(
    'falls back to image/* for %p',
    (value) => {
      expect(getImagePreviewType(value)).toBe('image/*')
    }
  )
})
