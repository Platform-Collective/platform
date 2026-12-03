//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

/**
 * Fills a disposable workspace with tracker data of a chosen size, for manual checks and
 * performance scenarios on realistic volumes:
 *
 * - employees (Person + Employee mixin, active);
 * - one classic tracker project with components (random leads);
 * - issues with a random assignee and component;
 * - change history: SEED_UPDATES assignee changes per issue, each one a TxUpdateDoc in `tx`.
 *
 *   node lib/seed-workspace.js
 *
 * Seeding is incremental: it only adds what is missing up to the requested counts, so a workspace
 * can be grown step by step (e.g. 100/1000, then 500/5000) and a partial run can be resumed.
 *
 * The workspace must exist and the PERF_EMAIL account must have access to it. In ws-tests the default
 * region is MongoDB and the "europe" region is CockroachDB (create it with tool-europe.sh --region europe).
 *
 * Tracker ids are used as strings so the package does not need tracker/task dependencies.
 */

import core, {
  generateId,
  SortingOrder,
  systemAccountUuid,
  TxOperations,
  type Class,
  type Doc,
  type Ref
} from '@hcengineering/core'
import { createRestTxOperations } from '@hcengineering/api-client'
import contact, { type Person } from '@hcengineering/contact'
import { generateToken } from '@hcengineering/server-token'
import { configFromEnv, createPerfContext } from './context'

const tracker = {
  Project: 'tracker:class:Project' as Ref<Class<Doc>>,
  Issue: 'tracker:class:Issue' as Ref<Class<Doc>>,
  Component: 'tracker:class:Component' as Ref<Class<Doc>>,
  NoParent: 'tracker:ids:NoParent' as Ref<Doc>,
  ClassingProjectType: 'tracker:ids:ClassingProjectType',
  Backlog: 'tracker:status:Backlog',
  TaskType: 'task:class:TaskType' as Ref<Class<Doc>>
}

const env = {
  workspace: process.env.SEED_WORKSPACE ?? 'perf-seed',
  users: Number(process.env.SEED_USERS ?? 100),
  issues: Number(process.env.SEED_ISSUES ?? 1000),
  /** Assignee changes per new issue (history rows in tx). */
  updates: Number(process.env.SEED_UPDATES ?? 3),
  components: Number(process.env.SEED_COMPONENTS ?? 10),
  // Keep this low: the transactor's postgres pool has 10 connections and a request can hold more than one,
  // so ~16 concurrent tx requests to one workspace can starve the pool and hang the workspace
  // (per-request connection reservation, USE_RESERVE_CTX).
  concurrency: Number(process.env.SEED_CONCURRENCY ?? 2)
}

const PROJECT_IDENTIFIER = 'SEED'
const NAME_PREFIX = 'Seed'

const FIRST = ['Anna', 'Boris', 'Clara', 'Dmitry', 'Elena', 'Felix', 'Greta', 'Hugo', 'Irina', 'Jonas', 'Kira', 'Leo']
const LAST = ['Smith', 'Ivanov', 'Muller', 'Jansen', 'Rossi', 'Novak', 'Berg', 'Kowalski', 'Silva', 'Petrov']

async function pool<T> (items: T[], size: number, fn: (it: T, i: number) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++
      await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker))
}

function progress (label: string, done: number, total: number): void {
  if (done % 200 === 0 || done === total) console.log(`  ${label}: ${done}/${total}`)
}

const pick = <T> (arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]

async function seed (): Promise<void> {
  const config = configFromEnv()
  if (['api-tests', 'api-tests-cr'].includes(env.workspace)) {
    throw new Error('SEED_WORKSPACE must be a disposable workspace, not one used by read scenarios')
  }
  const ctx = await createPerfContext({ ...config, workspace: env.workspace, regionWorkspace: '', writeWorkspace: '' })
  const ws = ctx.main
  const systemToken = generateToken(systemAccountUuid, ws.workspaceId, undefined, config.secret)
  // The system account has no social ids, so createRestTxOperations would send modifiedBy: undefined,
  // which NormalizeTxMiddleware rejects with 400. Sign the txes as core.account.System instead.
  const base = await createRestTxOperations(ws.endpoint, ws.workspaceId, systemToken)
  const ops = new TxOperations(base.client, core.account.System)

  // 1. Employees
  const existing = await ops.findAll(contact.mixin.Employee, { name: { $like: `${NAME_PREFIX}%` } })
  const toCreate = Math.max(0, env.users - existing.length)
  console.log(`employees: ${existing.length} exist, creating ${toCreate}`)
  let done = 0
  await pool(
    Array.from({ length: toCreate }, (_, i) => existing.length + i),
    env.concurrency,
    async (n) => {
      const personId = generateId<Person>()
      await ops.createDoc(
        contact.class.Person,
        contact.space.Contacts,
        { name: `${NAME_PREFIX}${pick(LAST)}${n},${pick(FIRST)}`, city: '', avatarType: 'color' as any },
        personId
      )
      await ops.createMixin(personId, contact.class.Person, contact.space.Contacts, contact.mixin.Employee, {
        active: true,
        role: 'USER'
      })
      progress('employees', ++done, toCreate)
    }
  )
  const employees = (await ops.findAll(contact.mixin.Employee, { name: { $like: `${NAME_PREFIX}%` } })).map(
    (it) => it._id
  )
  if (employees.length === 0) throw new Error('no seeded employees, set SEED_USERS > 0')

  // 2. Project + components
  let project: any = await ops.findOne(tracker.Project, { identifier: PROJECT_IDENTIFIER })
  if (project === undefined) {
    const projectId = generateId()
    await ops.createDoc(
      tracker.Project,
      core.space.Space,
      {
        name: 'Seed project',
        description: '',
        private: false,
        members: [ws.info.account],
        owners: [ws.info.account],
        archived: false,
        autoJoin: false,
        identifier: PROJECT_IDENTIFIER,
        sequence: 0,
        defaultIssueStatus: tracker.Backlog,
        defaultTimeReportDay: 'PreviousWorkDay',
        type: tracker.ClassingProjectType
      },
      projectId
    )
    await ops.createMixin(
      projectId,
      tracker.Project,
      core.space.Space,
      `${tracker.ClassingProjectType}:type:mixin` as any,
      {}
    )
    project = await ops.findOne(tracker.Project, { _id: projectId })
    console.log(`project ${PROJECT_IDENTIFIER} created`)
  }
  const space = project._id

  let components = (await ops.findAll(tracker.Component, { space })).map((it) => it._id)
  for (let i = components.length; i < env.components; i++) {
    const id = generateId()
    await ops.createDoc(
      tracker.Component,
      space,
      { label: `Seed component ${i}`, description: '', lead: pick(employees), comments: 0, attachments: 0 },
      id
    )
    components.push(id)
  }
  components = components.slice(0, Math.max(env.components, 1))

  // 3. Issues + change history
  const kind: any = await ops.findOne(tracker.TaskType, { parent: tracker.ClassingProjectType })
  if (kind === undefined) throw new Error('Classic project task type not found')

  const issueCount = (await ops.findAll(tracker.Issue, { space }, { limit: 1, total: true })).total
  const issuesToCreate = Math.max(0, env.issues - issueCount)
  console.log(`issues: ${issueCount} exist, creating ${issuesToCreate} (+${env.updates} assignee changes each)`)
  // project.sequence is bumped only at the end, so after a partial run take the highest existing number instead.
  const last: any = await ops.findOne(tracker.Issue, { space }, { sort: { number: SortingOrder.Descending } })
  const start = Math.max((project.sequence as number) ?? 0, (last?.number as number) ?? 0)
  done = 0
  await pool(
    Array.from({ length: issuesToCreate }, (_, i) => start + i + 1),
    env.concurrency,
    async (number) => {
      const issueId = generateId()
      await ops.addCollection(
        tracker.Issue,
        space,
        tracker.NoParent,
        tracker.Issue,
        'subIssues',
        {
          title: `Seed issue ${number}`,
          description: null,
          assignee: pick(employees),
          component: pick(components),
          number,
          status: tracker.Backlog,
          priority: 0,
          rank: `0|${number.toString().padStart(8, '0')}:`,
          comments: 0,
          subIssues: 0,
          startDate: null,
          dueDate: null,
          parents: [],
          remainingTime: 0,
          estimation: 0,
          reportedTime: 0,
          reports: 0,
          childInfo: [],
          identifier: `${PROJECT_IDENTIFIER}-${number}`,
          kind: kind._id
        },
        issueId as any
      )
      for (let r = 0; r < env.updates; r++) {
        await ops.updateDoc(tracker.Issue, space, issueId, { assignee: pick(employees) } as any)
      }
      progress('issues', ++done, issuesToCreate)
    }
  )
  if (issuesToCreate > 0) {
    await ops.updateDoc(tracker.Project, core.space.Space, space, { sequence: start + issuesToCreate } as any)
  }
  console.log(`seed done: workspace ${env.workspace}, project ${PROJECT_IDENTIFIER}`)
}

seed().then(
  () => process.exit(0),
  (err) => {
    console.error(err)
    // fetch() connection errors hide the target; print the addresses Node tried to connect to.
    const causes: any[] = err?.cause?.errors ?? (err?.cause !== undefined ? [err.cause] : [])
    const targets = causes
      .filter((e) => e?.address !== undefined)
      .map((e) => `${e.address as string}:${e.port as string} (${e.code as string})`)
    if (targets.length > 0) console.error('connection failed to:', targets.join(', '))
    process.exit(1)
  }
)
