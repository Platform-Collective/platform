/**
 * @jest-environment jsdom
 */

//
// Copyright © 2024 Hardcore Engineering Inc.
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

import {
  areEqualMarkups,
  isEmptyMarkup,
  isEmptyNode,
  jsonToMarkup,
  type MarkupMark,
  MarkupMarkType,
  MarkupNode,
  MarkupNodeType,
  markupToJSON,
  nodeDoc,
  nodeParagraph,
  nodeText
} from '@hcengineering/text-core'
import { Editor, getSchema } from '@tiptap/core'
import { CommonKit } from '../../kits/common-kit'
import { ServerKit } from '../../kits/server-kit'
import { getMarkup, htmlToJSON, htmlToMarkup, jsonToHTML, jsonToPmNode, jsonToText, pmNodeToJSON } from '../utils'

// mock tiptap functions
jest.mock('@tiptap/html', () => ({
  generateHTML: jest.fn(() => '<p>hello</p>'),
  generateJSON: jest.fn(() => ({
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }]
  }))
}))

const extensions = [ServerKit]

describe('EmptyMarkup', () => {
  it('is empty markup', async () => {
    const editor = new Editor({ extensions })
    expect(isEmptyMarkup(getMarkup(editor))).toBeTruthy()
  })
})

describe('getMarkup', () => {
  it('with empty content', async () => {
    const editor = new Editor({ extensions })
    expect(getMarkup(editor)).toEqual('{"type":"doc","content":[{"type":"paragraph","attrs":{"textAlign":null}}]}')
  })
  it('with some content', async () => {
    const editor = new Editor({ extensions, content: '<p>hello</p>' })
    expect(getMarkup(editor)).toEqual(
      '{"type":"doc","content":[{"type":"paragraph","attrs":{"textAlign":null},"content":[{"type":"text","text":"hello"}]}]}'
    )
  })
  it('with empty paragraphs as content', async () => {
    const editor = new Editor({ extensions, content: '<p></p><p></p>' })
    expect(getMarkup(editor)).toEqual(
      '{"type":"doc","content":[{"type":"paragraph","attrs":{"textAlign":null}},{"type":"paragraph","attrs":{"textAlign":null}}]}'
    )
  })
})

describe('isEmptyMarkup', () => {
  it('returns true for undefined content', async () => {
    expect(isEmptyMarkup(undefined)).toBeTruthy()
    expect(isEmptyMarkup('')).toBeTruthy()
  })
  it('returns true for empty content', async () => {
    const editor = new Editor({ extensions })
    expect(isEmptyMarkup(getMarkup(editor))).toBeTruthy()
  })
  it('returns true for empty paragraphs content', async () => {
    const editor = new Editor({ extensions, content: '<p></p><p></p><p></p>' })
    expect(isEmptyMarkup(getMarkup(editor))).toBeTruthy()
  })
  it('returns true for empty paragraphs content with spaces', async () => {
    const editor = new Editor({ extensions, content: '<p> </p><p> </p><p> </p>' })
    expect(isEmptyMarkup(getMarkup(editor))).toBeTruthy()
  })
  it('returns false for not empty content', async () => {
    const editor = new Editor({ extensions, content: '<p>hello</p>' })
    expect(isEmptyMarkup(getMarkup(editor))).toBeFalsy()
  })
  it('returns true for various empty content', async () => {
    expect(isEmptyMarkup(jsonToMarkup({ type: MarkupNodeType.doc }))).toBeTruthy()
    expect(isEmptyMarkup(jsonToMarkup({ type: MarkupNodeType.doc, content: [] }))).toBeTruthy()
    expect(
      isEmptyMarkup(jsonToMarkup({ type: MarkupNodeType.doc, content: [{ type: MarkupNodeType.paragraph }] }))
    ).toBeTruthy()
    expect(
      isEmptyMarkup(
        jsonToMarkup({ type: MarkupNodeType.doc, content: [{ type: MarkupNodeType.paragraph, content: [] }] })
      )
    ).toBeTruthy()
  })
})

describe('areEqualMarkups', () => {
  it('returns true for the same content', async () => {
    const markup = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"}]}]}'
    expect(areEqualMarkups(markup, markup)).toBeTruthy()
  })
  it('returns true for empty content', async () => {
    expect(
      areEqualMarkups('{"type":"doc","content":[]}', '{"type":"doc","content":[{"type":"paragraph"}]}')
    ).toBeTruthy()
    expect(
      areEqualMarkups(
        '{"type":"doc","content":[{"type":"paragraph"}]}',
        '{"type":"doc","content":[{"type":"paragraph","content":[]}]}'
      )
    ).toBeTruthy()
  })
  it('returns true for same content but empty marks and attrs', async () => {
    expect(
      areEqualMarkups(
        '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"}]}]}',
        '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello","content":[],"marks":[],"attrs": {"color": null}}]}]}'
      )
    ).toBeTruthy()
  })
  it('returns false for same content but trailing hard breaks', async () => {
    expect(
      areEqualMarkups(
        '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello","marks":[]}]}]}',
        '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"},{"type":"hardBreak"}]}]}'
      )
    ).toBeFalsy()
    expect(
      areEqualMarkups(
        '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"}]}]}',
        '{"type":"doc","content":[{"type":"hardBreak"},{"type":"paragraph","content":[{"type":"text","text":"hello"}]},{"type":"hardBreak"}]}'
      )
    ).toBeFalsy()
  })
  it('returns false for different content', async () => {
    expect(
      areEqualMarkups(
        '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"}]}]}',
        '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"world"}]}]}'
      )
    ).toBeFalsy()
  })
  it('returns false for different marks', async () => {
    expect(
      areEqualMarkups(
        '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello","marks":[{"type":"bold"}]}]}]}',
        '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello","marks":[{"type":"italic"}]}]}]}'
      )
    ).toBeFalsy()
  })
})

describe('isEmptyNode', () => {
  it('returns true for empty doc node', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.doc,
      content: []
    }
    expect(isEmptyNode(node)).toBeTruthy()
  })

  it('returns true for empty paragraph node', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.paragraph,
          content: []
        }
      ]
    }
    expect(isEmptyNode(node)).toBeTruthy()
  })

  it('returns true for empty text node', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.paragraph,
          content: [
            {
              type: MarkupNodeType.text,
              text: ''
            }
          ]
        }
      ]
    }
    expect(isEmptyNode(node)).toBeTruthy()
  })

  it('returns false for non-empty text node', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.paragraph,
      content: [
        {
          type: MarkupNodeType.text,
          text: 'Hello, world!'
        }
      ]
    }
    expect(isEmptyNode(node)).toBeFalsy()
  })

  it('returns false for non-empty text node', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.paragraph,
      content: [
        {
          type: MarkupNodeType.horizontal_rule
        }
      ]
    }
    expect(isEmptyNode(node)).toBeFalsy()
  })

  it('returns false for non-empty node', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.paragraph,
      content: [
        {
          type: MarkupNodeType.text,
          text: 'Hello, world!'
        }
      ]
    }
    expect(isEmptyNode(node)).toBeFalsy()
  })
})

describe('markupToJSON', () => {
  it('with empty content', async () => {
    expect(markupToJSON('')).toEqual({ type: 'doc', content: [{ type: 'paragraph', content: [] }] })
  })
  it('with some content', async () => {
    const markup = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"}]}]}'
    expect(markupToJSON(markup)).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hello' }] }]
    })
  })
})

describe('jsonToMarkup', () => {
  it('with some content', async () => {
    const json: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.paragraph,
          content: [
            {
              type: MarkupNodeType.text,
              text: 'hello'
            }
          ]
        }
      ]
    }
    expect(jsonToMarkup(json)).toEqual(
      '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"}]}]}'
    )
  })
})

describe('pmNodeToJSON', () => {
  it('converts ProseMirrorNode to Markup', () => {
    const schema = getSchema(extensions)
    const node = schema.node('paragraph', {}, [schema.text('Hello, world!')])

    const json: MarkupNode = {
      type: MarkupNodeType.paragraph,
      attrs: { textAlign: null },
      content: [nodeText('Hello, world!')]
    }
    expect(pmNodeToJSON(node)).toEqual(json)
  })
})

describe('jsonToPmNode', () => {
  it('converts json to ProseMirrorNode', () => {
    const markup = '{"type":"paragraph","content":[{"type":"text","text":"Hello, world!"}]}'
    const node = jsonToPmNode(markupToJSON(markup))

    expect(node.type.name).toEqual('paragraph')
    expect(node.content.childCount).toEqual(1)
    expect(node.content.child(0).type.name).toEqual('text')
    expect(node.content.child(0).text).toEqual('Hello, world!')
  })

  it('ServerKit schema includes node-uuid mark and parses text carrying it (QMS anchors)', () => {
    const schema = getSchema(extensions)
    expect(schema.marks['node-uuid']).toBeDefined()
    const json: MarkupNode = {
      type: MarkupNodeType.doc,
      content: [
        {
          type: MarkupNodeType.paragraph,
          attrs: { textAlign: null },
          content: [
            {
              type: MarkupNodeType.text,
              text: 'hello',
              marks: [{ type: 'node-uuid' } as unknown as MarkupMark]
            }
          ]
        }
      ]
    }
    const node = jsonToPmNode(json, schema)
    expect(node.type.name).toEqual('doc')
    const para = node.content.child(0)
    const text = para.content.child(0)
    expect(text.marks.some((m) => m.type.name === 'node-uuid')).toBeTruthy()
  })
})

describe('htmlToMarkup', () => {
  it('converts HTML to Markup', () => {
    const html = '<p>hello</p>'
    const expectedMarkup = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hello"}]}]}'
    expect(htmlToMarkup(html)).toEqual(expectedMarkup)
  })
})

describe('htmlToJSON', () => {
  it('converts HTML to JSON', () => {
    const html = '<p>hello</p>'
    const json = nodeDoc(nodeParagraph(nodeText('hello')))
    expect(htmlToJSON(html)).toEqual(json)
  })
})

describe('jsonToHTML', () => {
  it('converts JSON to HTML', () => {
    const json = nodeDoc(nodeParagraph(nodeText('hello')))
    const html = '<p>hello</p>'
    expect(jsonToHTML(json)).toEqual(html)
  })
})

describe('jsonToText', () => {
  it('returns text for text node', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.paragraph,
      content: [
        {
          type: MarkupNodeType.text,
          text: 'Hello, world!'
        }
      ]
    }
    expect(jsonToText(node)).toEqual('Hello, world!')
  })
  it('returns concatenated text for block node with multiple children', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.paragraph,
      content: [
        {
          type: MarkupNodeType.text,
          text: 'Hello '
        },
        {
          type: MarkupNodeType.text,
          text: 'world!'
        }
      ]
    }
    expect(jsonToText(node)).toEqual('Hello world!')
  })
  it('keeps lines apart that are separated by a line break', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.paragraph,
      content: [
        { type: MarkupNodeType.text, text: 'first' },
        { type: MarkupNodeType.hard_break },
        { type: MarkupNodeType.text, text: 'second' }
      ]
    }
    expect(jsonToText(node)).toEqual('first\nsecond')
  })
  it('returns text for node with link', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.paragraph,
      content: [
        {
          type: MarkupNodeType.text,
          text: 'Hello! Check out '
        },
        {
          type: MarkupNodeType.text,
          text: 'this page',
          marks: [
            {
              type: MarkupMarkType.link,
              attrs: {
                href: 'http://example.com/'
              }
            }
          ]
        },
        {
          type: MarkupNodeType.text,
          text: '!'
        }
      ]
    }
    expect(jsonToText(node)).toEqual('Hello! Check out this page!')
  })
  it('returns empty string for block node with no children', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.paragraph,
      content: []
    }
    expect(jsonToText(node)).toEqual('')
  })
  it('returns error for text node with no text', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.text,
      text: ''
    }
    expect(() => jsonToText(node)).toThrow('Empty text nodes are not allowed')
  })
  it('returns error for block node with empty children', () => {
    const node: MarkupNode = {
      type: MarkupNodeType.paragraph,
      content: [
        {
          type: MarkupNodeType.text,
          text: ''
        },
        {
          type: MarkupNodeType.text,
          text: ''
        }
      ]
    }
    expect(() => jsonToText(node)).toThrow('Empty text nodes are not allowed')
  })
})

describe('gif node in the server kit', () => {
  // without this registration the collaborator strips the node server-side, so a GIF
  // survives locally and disappears once the message syncs. The emoji node is registered the
  // same way for the same reason.
  it('is present in the server kit schema', () => {
    const schema = getSchema(extensions)
    expect(schema.nodes.gif).toBeDefined()
  })

  // a gif must be selectable and must not be an atom, unlike emoji. This is the one of
  // the four reasons not to reuse insertEmoji that no serializer test covers.
  it('is selectable and not an atom, unlike emoji', () => {
    const schema = getSchema(extensions)
    expect(schema.nodes.gif.spec.atom).not.toBe(true)
    expect(schema.nodes.gif.spec.selectable).not.toBe(false)
    expect(schema.nodes.emoji.spec.atom).toBe(true)
    expect(schema.nodes.emoji.spec.selectable).toBe(false)
  })
})

describe('CommonKit link paste rules', () => {
  let editor: Editor

  beforeEach(() => {
    editor = new Editor({ extensions: [CommonKit] })
  })

  afterEach(() => {
    editor.destroy()
  })

  function links (): Array<{ text: string, href: string | null }> {
    return Array.from(editor.view.dom.querySelectorAll('a')).map((link) => ({
      text: link.textContent ?? '',
      href: link.getAttribute('href')
    }))
  }

  it.each([
    '<a href="https://curl2url.com">https://curl2url.com</a>',
    "<a href='https://curl2url.com'>https://curl2url.com</a>",
    'Before <a href="https://curl2url.com">https://curl2url.com</a> after'
  ])('keeps markup outside links when pasting literal HTML: %s', (text) => {
    editor.view.pasteText(text, new Event('paste') as ClipboardEvent)

    expect(editor.state.doc.textContent).toBe(text)
    expect(links()).toEqual([
      { text: 'https://curl2url.com', href: 'https://curl2url.com' },
      { text: 'https://curl2url.com', href: 'https://curl2url.com' }
    ])
  })

  it.each([
    'https://curl2url.com',
    'https://example.com/path?q=one&other=two#section',
    "https://example.com/it's",
    'https://example.com/%3Ctag%3E',
    'person@example.com'
  ])('preserves ordinary pasted links: %s', (text) => {
    editor.view.pasteText(text, new Event('paste') as ClipboardEvent)

    expect(links()).toEqual([{ text, href: text.includes('@') ? 'mailto:' + text : text }])
  })

  it('does not link a filename, pasted or typed followed by a space', () => {
    editor.view.pasteText('FOO_BAR.MP3 ', new Event('paste') as ClipboardEvent)
    expect(links()).toEqual([])

    editor.commands.clearContent()
    for (const char of 'FOO_BAR.MP3 ') {
      editor.view.dispatch(editor.state.tr.insertText(char))
    }
    expect(links()).toEqual([])
  })

  it('still links a URL typed followed by a space', () => {
    for (const char of 'https://curl2url.com ') {
      editor.view.dispatch(editor.state.tr.insertText(char))
    }

    expect(links()).toEqual([{ text: 'https://curl2url.com', href: 'https://curl2url.com' }])
  })

  it('preserves rich HTML links with a different label', () => {
    editor.view.pasteHTML('<a href="https://curl2url.com">Example</a>', new Event('paste') as ClipboardEvent)

    expect(editor.state.doc.textContent).toBe('Example')
    expect(links()).toEqual([{ text: 'Example', href: 'https://curl2url.com' }])
  })
})
