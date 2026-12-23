// SPDX-License-Identifier: EPL-2.0

import type { ChatMessage } from '@hcengineering/chunter'
import { type DocumentQuery, type FindPageOptions, type FindPageResult, SortingOrder } from '@hcengineering/core'

const PAGE_SIZE = 100
const MAX_MESSAGES = 1000

export interface MessageSearchState {
  messages: ChatMessage[]
  loading: boolean
  hasMore: boolean
}

export type FindMessages = (
  query: DocumentQuery<ChatMessage>,
  options: FindPageOptions<ChatMessage>
) => Promise<FindPageResult<ChatMessage>>

export class MessageSearch {
  private version = 0
  private query: DocumentQuery<ChatMessage> = {}
  private nextCursor: string | undefined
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
    this.nextCursor = undefined
    this.version++
    this.setState({ messages: [], loading: false, hasMore: false })
    if (!Object.values(query).some((value) => value !== undefined)) return
    await this.load()
  }

  async loadMore (): Promise<void> {
    if (this.destroyed || this.state.loading || !this.state.hasMore) return
    await this.load()
  }

  private setState (state: MessageSearchState): void {
    this.state = state
    this.publish(state)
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
      const result = await this.find(this.query, {
        sort: { createdOn: SortingOrder.Descending, _id: SortingOrder.Descending },
        limit,
        cursor: this.nextCursor
      })
      if (this.destroyed || version !== this.version) return
      const total = offset + result.docs.length
      this.nextCursor = result.nextCursor
      this.setState({
        messages: [...this.state.messages, ...result.docs],
        loading: false,
        hasMore: total < MAX_MESSAGES && result.nextCursor !== undefined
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
