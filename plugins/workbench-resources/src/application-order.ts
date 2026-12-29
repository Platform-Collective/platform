// SPDX-License-Identifier: EPL-2.0

import type { Ref } from '@hcengineering/core'
import type { Application } from '@hcengineering/workbench'

export function applicationGroup (app: Application): 'top' | 'mid' | 'bottom' {
  return app.position === 'top' || app.position === 'bottom' ? app.position : 'mid'
}

export function byApplicationOrder (a: Application, b: Application): number {
  return (a.order ?? Infinity) - (b.order ?? Infinity)
}

export function orderedApplications (
  apps: Application[],
  order: ReadonlyArray<Ref<Application>> | undefined
): Application[] {
  const top = apps.filter((app) => applicationGroup(app) === 'top').sort(byApplicationOrder)
  const middle = apps.filter((app) => applicationGroup(app) === 'mid').sort(byApplicationOrder)
  const bottom = apps.filter((app) => applicationGroup(app) === 'bottom')
  if (order === undefined) return [...top, ...middle, ...bottom]

  const rank = new Map(order.map((id, index) => [id, index]))
  return [top, middle, bottom].flatMap((group) => {
    const ranked = group.filter((app) => rank.has(app._id))
    ranked.sort((a, b) => (rank.get(a._id) ?? 0) - (rank.get(b._id) ?? 0))
    let next = 0
    return group.map((app) => (rank.has(app._id) ? ranked[next++] : app))
  })
}

export function moveApplication (
  apps: Application[],
  order: ReadonlyArray<Ref<Application>> | undefined,
  app: Application,
  direction: 'up' | 'down' | 'first'
): Array<Ref<Application>> | undefined {
  const group = applicationGroup(app)
  const ids = orderedApplications(apps, order)
    .filter((item) => applicationGroup(item) === group)
    .map((item) => item._id)
  const index = ids.indexOf(app._id)
  const target = direction === 'first' ? 0 : index + (direction === 'up' ? -1 : 1)
  if (index < 0 || target < 0 || target >= ids.length || target === index) return

  ids.splice(index, 1)
  ids.splice(target, 0, app._id)
  const available = new Set(ids)
  let next = 0
  const result = [...new Set(order)].map((id) => (available.has(id) ? ids[next++] : id))
  return [...result, ...ids.slice(next)]
}
