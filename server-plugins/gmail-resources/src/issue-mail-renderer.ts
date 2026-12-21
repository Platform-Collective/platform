// SPDX-License-Identifier: EPL-2.0

import notification from '@hcengineering/notification'
import { translate } from '@hcengineering/platform'
import type { Content } from '@hcengineering/server-notification-resources'
import tracker from '@hcengineering/tracker'
import { escapeMailHtml, mailParagraph } from './mail-layout'
import type { IssueMailContext } from './mail-content-types'

const MAIL_TEXT_RULE = '-'.repeat(40)

function issueLink (href: string): string | undefined {
  try {
    const url = new URL(href)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
  } catch {
    // Relative links aren't useful in a mail client.
  }
}

export async function renderIssueMail (
  context: IssueMailContext,
  subject: string,
  locale?: string,
  subjectTemplate?: string
): Promise<Content> {
  const heading = `${context.identifier} · ${context.title}`
  const event = context.actor === '' ? context.event : `${context.event} · ${context.actor}`
  const text = [heading, event]
  const html = [`<h1>${escapeMailHtml(heading)}</h1>`, mailParagraph(event)]
  const { change, comment } = context
  if (change !== undefined) {
    const { label, from, to } = change
    const modified = await translate(notification.string.MailChangeModified, {}, locale)
    const value = to === undefined ? modified : from === undefined || from === to ? to : `${from} → ${to}`
    const entry = `${label}: ${value}`
    text.push(entry)
    html.push(`<p><strong>${escapeMailHtml(label)}</strong>: ${escapeMailHtml(value)}</p>`)
  }
  if (comment !== undefined) {
    text.push('', comment.excerpt)
    html.push(mailParagraph(comment.excerpt))
  }
  if (context.earlier.length !== 0) {
    const earlier = await translate(notification.string.MailEarlierActivity, {}, locale)
    text.push('', MAIL_TEXT_RULE, earlier)
    html.push(`<hr /><h2 style="color:#59636e">${escapeMailHtml(earlier)}</h2>`)
    const date = new Intl.DateTimeFormat(locale ?? 'en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
    for (const { excerpt, timestamp, author } of context.earlier) {
      const parts = [author, date.format(timestamp) + ' (UTC)'].filter((value) => value !== undefined)
      const caption = parts.join(' · ')
      text.push('', '  ' + caption, ...excerpt.split('\n').map((line) => (line === '' ? '' : '  ' + line)))
      html.push(`<div style="padding-left:12px;color:#59636e">${mailParagraph(caption)}${mailParagraph(excerpt)}</div>`)
    }
  }
  const link = issueLink(context.issueUrl)
  if (link !== undefined) {
    const open = await translate(notification.string.MailOpenIssue, {}, locale)
    text.push('', `${open}: ${link}`)
    html.push(`<p><a href="${escapeMailHtml(link)}">${escapeMailHtml(open)}</a></p>`)
  }
  // Recognize the complete built-in patterns so custom subject wording is preserved.
  if (locale !== undefined) {
    if (subjectTemplate === '{doc} updated') {
      subject = `${heading} · ${context.event}`
    } else if (subjectTemplate === '{doc} was assigned to you') {
      const assigned = await translate(tracker.string.IssueAssignedToYou, {}, locale)
      subject = `${heading} · ${assigned}`
    }
  }
  return { subject, html: html.join('\n'), text: text.join('\n') }
}
