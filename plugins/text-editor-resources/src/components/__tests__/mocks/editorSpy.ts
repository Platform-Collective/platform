// SPDX-License-Identifier: EPL-2.0

// What the stand-in TextEditor was asked to do, so a test can see what reached the editor.
export const editorSpy = {
  appendMarkup: jest.fn(),
  insertEmoji: jest.fn(),
  insertGif: jest.fn(),
  insertText: jest.fn(),
  focus: jest.fn(),
  setEditable: jest.fn()
}
