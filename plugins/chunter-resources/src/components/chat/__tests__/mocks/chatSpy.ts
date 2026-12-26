// SPDX-License-Identifier: EPL-2.0

export interface MockDoc {
  _id: string
  title?: string
}

interface ChatSpy {
  sent: string[]
  select: (object: unknown) => void
}

export const chatSpy: ChatSpy = {
  sent: [],
  select: () => {}
}
