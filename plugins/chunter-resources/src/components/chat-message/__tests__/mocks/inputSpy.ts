// SPDX-License-Identifier: EPL-2.0

// What the stand-in AttachmentRefInput was given, and the editor handler its button hands to an action.
export const inputSpy = {
  mounted: [] as Array<{ emojiAction: unknown, _class: unknown, autofocus: unknown }>,
  editorHandler: {
    insertEmoji: jest.fn(),
    insertGif: jest.fn(),
    insertText: jest.fn(),
    focus: jest.fn()
  }
}
