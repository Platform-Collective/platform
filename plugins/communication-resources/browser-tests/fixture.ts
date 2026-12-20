// SPDX-License-Identifier: EPL-2.0

import type { Card } from '@hcengineering/card'
import { MessageType, type Message } from '@hcengineering/communication-types'
import MessagePresenter from '../src/components/message/MessagePresenter.svelte'
import { Popup } from './ui'
import { messageEditingStore } from '../src/stores'

const card: Card = {
  _id: 'card' as Card['_id'],
  _class: 'card-class' as Card['_class'],
  space: 'space' as Card['space'],
  modifiedOn: 0,
  modifiedBy: 'author' as Card['modifiedBy'],
  title: 'Chat',
  content: '' as Card['content'],
  blobs: {},
  parentInfo: [],
  rank: ''
}

function message (id: string): Message {
  return {
    id: id as Message['id'],
    created: new Date(1),
    creator: 'author' as Message['creator'],
    cardId: card._id,
    content: `Message ${id}: content must stay visible `.repeat(8),
    type: MessageType.Text,
    reactions: {},
    attachments: [],
    threads: []
  }
}

const host = document.querySelector('#messages') as HTMLElement
const presenters = ['first', 'second', 'readonly'].map(
  (id) =>
    new MessagePresenter({
      target: host,
      props: { card, message: message(id), compact: true, readonly: id === 'readonly' }
    })
)
const popup = new Popup({ target: document.querySelector('#popups') as HTMLElement })

Object.assign(window, {
  messageActionsFixture: {
    editFirst: () => {
      messageEditingStore.set('first')
    },
    stopEditing: () => {
      messageEditingStore.set(undefined)
    },
    destroy: () => {
      popup.$destroy()
      presenters.forEach((presenter) => {
        presenter.$destroy()
      })
    }
  }
})
