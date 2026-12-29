// SPDX-License-Identifier: EPL-2.0

export interface MailChange {
  label: string
  from?: string
  to?: string
}

export interface MailComment {
  excerpt: string
  timestamp: number
  author?: string
}

export interface IssueMailContext {
  identifier: string
  title: string
  event: string
  issueUrl: string
  actor: string
  change?: MailChange
  comment?: MailComment
  earlier: MailComment[]
}
