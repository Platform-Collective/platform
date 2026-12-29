// SPDX-License-Identifier: EPL-2.0

import { type ImportWorkspace } from './importer'

interface ContentNode {
  subdocs?: ContentNode[]
  comments?: Array<{ attachments?: unknown[] }>
}

/** Describes the parsed import data by numbers only. */
export function summarizeImport (data: ImportWorkspace): string {
  let documents = 0
  let comments = 0
  let attachments = data.attachments?.length ?? 0
  const pending: ContentNode[] = (data.spaces ?? []).flatMap((space) => space.docs as ContentNode[])
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    documents++
    comments += node.comments?.length ?? 0
    for (const comment of node.comments ?? []) attachments += comment.attachments?.length ?? 0
    for (const child of node.subdocs ?? []) pending.push(child)
  }
  const { docs, mixins, updates, files } = data.unifiedDocs ?? {}
  return Object.entries({
    'project types': data.projectTypes?.length,
    spaces: data.spaces?.length,
    documents,
    comments,
    attachments,
    'unified documents': docs?.length,
    mixins: mixins?.length,
    updates: updates?.length,
    files: files?.length
  })
    .map(([name, count]) => `${name}: ${count ?? 0}`)
    .join(', ')
}
