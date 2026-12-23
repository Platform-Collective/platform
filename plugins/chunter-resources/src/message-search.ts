// SPDX-License-Identifier: EPL-2.0

import type { ChatMessage } from '@hcengineering/chunter'
import { type DocumentQuery, type FindOptions, SortingOrder } from '@hcengineering/core'

const PAGE_SIZE = 100
const MAX_MESSAGES = 1000

export interface MessageSearchState {
  messages: ChatMessage[]
  loading: boolean
  hasMore: boolean
}

export type FindMessages = (
  query: DocumentQuery<ChatMessage>,
  options: FindOptions<ChatMessage>
) => Promise<ChatMessage[]>

export class MessageSearch {
  private version = 0
  private query: DocumentQuery<ChatMessage> = {}
  private destroyed = false
  private state: MessageSearchState = { messages: [], loading: false, hasMore: false }

  constructor (
    private readonly find: FindMessages,
    private readonly publish: (state: MessageSearchState) => void,
    private readonly onError: (error: unknown) => void
  ) {}

  async setQuery (query: DocumentQuery<ChatMessage>): Promise<void> {
    if (this.destroyed) return
    this.query = query
    this.version++
    this.setState({ messages: [], loading: false, hasMore: false })
    if (!Object.values(query).some((value) => value !== undefined)) return
    await this.load()
  }

  async loadMore (): Promise<void> {
    if (this.destroyed || this.state.loading || !this.state.hasMore) return
    const last = this.state.messages[this.state.messages.length - 1]
    if (last?.createdOn === undefined) {
      this.setState({ ...this.state, hasMore: false })
      return
    }
    await this.load()
  }

  private setState (state: MessageSearchState): void {
    this.state = state
    this.publish(state)
  }

  private pageQuery (): DocumentQuery<ChatMessage> {
    const last = this.state.messages[this.state.messages.length - 1]
    if (last?.createdOn === undefined) return this.query
    const cursor: DocumentQuery<ChatMessage> = {
      $or: [
        { createdOn: { $lt: last.createdOn } },
        { createdOn: last.createdOn, _id: { $lt: last._id } }
      ]
    }
    return { ...this.query, $and: [...(this.query.$and ?? []), cursor] }
  }

  private async load (): Promise<void> {
    const version = this.version
    const offset = this.state.messages.length
    const limit = Math.min(PAGE_SIZE, MAX_MESSAGES - offset)
    if (limit <= 0) {
      this.setState({ ...this.state, hasMore: false })
      return
    }
    this.setState({ ...this.state, loading: true })
    try {
      const messages = await this.find(this.pageQuery(), {
        sort: { createdOn: SortingOrder.Descending, _id: SortingOrder.Descending },
        limit: limit + 1
      })
      if (this.destroyed || version !== this.version) return
      const page = messages.slice(0, limit)
      const total = offset + page.length
      this.setState({
        messages: [...this.state.messages, ...page],
        loading: false,
        hasMore: total < MAX_MESSAGES && messages.length > limit
      })
    } catch (error) {
      if (this.destroyed || version !== this.version) return
      this.setState({ ...this.state, loading: false })
      this.onError(error)
    }
  }

  destroy (): void {
    this.destroyed = true
    this.version++
  }
}
