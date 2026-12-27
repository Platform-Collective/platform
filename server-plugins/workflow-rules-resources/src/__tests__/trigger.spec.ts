// SPDX-License-Identifier: EPL-2.0
//
// Copyright © 2026 Platform Collective Contributors
//
// Trigger-level tests for OnWorkflowRuleMirror. Validates the behavior
// Michael flagged in the review: derived-tx skip, isValidRule shape
// enforcement, own-property forwardMap lookup, missing TaskType and
// ambiguous child counterpart as absence, batch pending-status map across
// multiple rules and multiple source transactions, target-side
// authorization gate, and PluginConfiguration kill switch.

import contact from '@hcengineering/contact'
import core, {
  AccountRole,
  SortingOrder,
  TxFactory,
  type AccountUuid,
  type PersonId,
  type Ref
} from '@hcengineering/core'
import { MeasureMetricsContext } from '@hcengineering/measurements'
import { ApplyTxMiddleware, TriggersMiddleware } from '@hcengineering/middleware'
import { makeRank } from '@hcengineering/rank'
import task from '@hcengineering/task'
import tracker, { IssuePriority } from '@hcengineering/tracker'
import workflowRules, { workflowRulesId } from '@hcengineering/workflow-rules'

import { OnWorkflowRuleMirror as _OnWorkflowRuleMirror, isValidRule } from '../index'

// Cast once so each test can pass plain fixture objects as Tx[].
const invokeMirror = _OnWorkflowRuleMirror as unknown as (txes: Any[], control: Any) => Promise<Any[]>

/**
 * Unwrap one level of TxApplyIf for assertion convenience. Rev-6 wraps
 * every derived status update in a TxApplyIf with a live-status match;
 * the existing tests assert directly on the TxUpdateDoc shape, so this
 * helper returns the inner tx with the enclosing match attached under
 * `_applyIfMatch` for the handful of tests that need it. New tests can
 * use `rawEmit()` to see the full wrapper.
 */
function unwrapApplyIf (tx: Any): Any {
  if (tx == null || tx._class !== core.class.TxApplyIf) return tx
  const inner = Array.isArray(tx.txes) ? tx.txes[0] : undefined
  if (inner == null) return tx
  return { ...inner, _applyIfMatch: tx.match, _applyIfModifiedBy: tx.modifiedBy, _applyIfModifiedOn: tx.modifiedOn }
}

async function OnWorkflowRuleMirror (txes: Any[], control: Any): Promise<Any[]> {
  // Single-invocation fixtures use their input as the complete request.
  const raw = await invokeMirror(txes, { ...control, txes: control.txes ?? txes })
  return raw.map(unwrapApplyIf)
}

async function rawEmit (txes: Any[], control: Any): Promise<Any[]> {
  return await invokeMirror(txes, { ...control, txes: control.txes ?? txes })
}

type Any = Record<string, any>

const S = {
  backlog: 'status:backlog',
  todo: 'status:todo',
  inProgress: 'status:in-progress',
  review: 'status:review',
  done: 'status:done'
}

const PROJ_A = 'proj:a'
const PROJ_B = 'proj:b'

const ACC_ADMIN = 'acc-admin' as AccountUuid
const ACC_MEMBER = 'acc-member' as AccountUuid
const ACC_OUTSIDER = 'acc-outsider' as AccountUuid

const SOC_ADMIN = 'social:admin'
const SOC_MEMBER = 'social:member'
const SOC_OUTSIDER = 'social:outsider'

function issue (over: Any = {}): Any {
  return {
    _id: 'issue:default',
    _class: tracker.class.Issue,
    space: PROJ_A,
    kind: 'task-type:a',
    status: S.backlog,
    attachedTo: undefined,
    attachedToClass: tracker.class.Issue,
    collection: 'subIssues',
    ...over
  }
}

function updateTx (newStatus: string, over: Any = {}): Any {
  return {
    _class: core.class.TxUpdateDoc,
    space: core.space.Tx,
    objectId: 'issue:a1',
    objectClass: tracker.class.Issue,
    modifiedBy: SOC_MEMBER,
    modifiedOn: 1000,
    operations: { status: newStatus },
    ...over
  }
}

function rule (over: Any = {}): Any {
  return {
    _id: 'rule:a-to-b',
    _class: workflowRules.class.WorkflowRule,
    space: PROJ_A,
    linkedProject: PROJ_B,
    linkKind: 'subIssue',
    forwardMap: { [S.inProgress]: S.inProgress, [S.review]: S.done },
    allowedLoops: [],
    enabled: true,
    ...over
  }
}

function project (over: Any = {}): Any {
  return {
    _id: PROJ_B,
    _class: tracker.class.Project,
    members: [ACC_MEMBER],
    owners: [],
    ...over
  }
}

function projectA (over: Any = {}): Any {
  return {
    _id: PROJ_A,
    _class: tracker.class.Project,
    members: [ACC_MEMBER],
    owners: [],
    ...over
  }
}

/** Compact helper for the common "parent in A + child in B linked to it" fixture. */
function linkedPair (childOver: Any = {}): Any[] {
  return [issue({ _id: 'issue:a1' }), issue({ _id: 'issue:b1', space: PROJ_B, attachedTo: 'issue:a1', ...childOver })]
}

function matches (value: unknown, criteria: any): boolean {
  if (criteria !== null && typeof criteria === 'object') {
    if (Array.isArray(criteria.$in)) return criteria.$in.includes(value)
    return false
  }
  return value === criteria
}

interface WorldOptions {
  issues?: Any[]
  rules?: Any[]
  projects?: Any[]
  taskTypes?: Any[]
  pluginEnabled?: boolean
  pluginConfigs?: Any[]
  contextCache?: Map<string, any>
  // Complete request and identity for `control.txes`. Sharing the SAME
  // array simulates dispatcher groups within one request; different
  // arrays simulate wrapPipeline reuse across requests.
  controlTxes?: any[]
  authAccount?: AccountUuid
  authRole?: AccountRole
  modifiedBySocial?: string
}

function makeControl (opts: WorldOptions = {}): any {
  const issues = opts.issues ?? []
  const rulesList = opts.rules ?? []
  const projects = opts.projects ?? [project()]
  const taskTypes = opts.taskTypes ?? [
    { _id: 'task-type:a', _class: task.class.TaskType, statuses: [S.backlog, S.todo, S.inProgress, S.review, S.done] },
    { _id: 'task-type:b', _class: task.class.TaskType, statuses: [S.backlog, S.todo, S.inProgress, S.review, S.done] }
  ]
  // Default: an explicitly enabled PluginConfiguration row exists. This
  // mirrors what the Configure page writes when an Owner opts in. The
  // trigger fails closed when the row is missing or disabled, so the
  // positive tests need the row to be present.
  const configs =
    opts.pluginEnabled === false
      ? [{ _id: 'pc:1', _class: core.class.PluginConfiguration, pluginId: workflowRulesId, enabled: false }]
      : opts.pluginEnabled === undefined && opts.pluginConfigs !== undefined
        ? opts.pluginConfigs
        : [{ _id: 'pc:1', _class: core.class.PluginConfiguration, pluginId: workflowRulesId, enabled: true }]

  const socialStringsToUsers = new Map<string, { accontUuid: AccountUuid, role: AccountRole }>()
  socialStringsToUsers.set(SOC_ADMIN, { accontUuid: ACC_ADMIN, role: AccountRole.Admin })
  socialStringsToUsers.set(SOC_MEMBER, { accontUuid: ACC_MEMBER, role: AccountRole.User })
  socialStringsToUsers.set(SOC_OUTSIDER, { accontUuid: ACC_OUTSIDER, role: AccountRole.User })

  const findAll = jest.fn(async (_ctx: unknown, _class: Ref<any>, q: any, _o?: any) => {
    if (_class === tracker.class.Issue) {
      return issues.filter((i) => {
        if (q._id !== undefined && !matches(i._id, q._id)) return false
        if (q.space !== undefined && !matches(i.space, q.space)) return false
        if (q.attachedTo !== undefined && !matches(i.attachedTo, q.attachedTo)) return false
        if (q.attachedToClass !== undefined && !matches(i.attachedToClass, q.attachedToClass)) return false
        if (q.collection !== undefined && !matches(i.collection, q.collection)) return false
        return true
      })
    }
    if (_class === workflowRules.class.WorkflowRule) {
      return rulesList.filter(
        (r) =>
          (q.space === undefined || matches(r.space, q.space)) && (q.enabled === undefined || r.enabled === q.enabled)
      )
    }
    if (_class === tracker.class.Project) {
      return projects.filter((p) => q._id === undefined || matches(p._id, q._id))
    }
    if (_class === task.class.TaskType) {
      return taskTypes.filter((t) => q._id === undefined || matches(t._id, q._id))
    }
    return []
  })

  const modelDb = {
    findAllSync: (cls: Ref<any>, q: any): any[] => {
      if (cls === core.class.PluginConfiguration) {
        return configs.filter((c) => q.pluginId === undefined || c.pluginId === q.pluginId)
      }
      return []
    }
  }

  const txFactory = new TxFactory(SOC_MEMBER as PersonId, true)

  const hierarchy = {
    isDerived: (child: any, base: any): boolean => child === base || child === tracker.class.Issue
  }

  const ctx: any = {
    contextData: { socialStringsToUsers },
    warn: jest.fn(),
    info: jest.fn()
  }

  // Per-root-tx (per-request) store. Shared across invocations within one
  // request by passing the same Map in via opts.contextCache.
  const contextCache = opts.contextCache ?? new Map<string, any>()
  // Request identity. The trigger tracks each `control.txes` array on a
  // reused `SessionData` (wrapPipeline case).
  const txes = opts.controlTxes

  return { ctx, findAll, modelDb, txFactory, hierarchy, contextCache, txes }
}

const DISPATCH_ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0]
]

async function dispatchRequest (request: Any[], groups: Any[][], opts: WorldOptions): Promise<Any[]> {
  const control = makeControl({ ...opts, controlTxes: [...request] })
  const result: Any[] = []
  for (const group of groups) {
    // Like Triggers.applyTrigger: change the group factory, retain the
    // complete request identity, and append outputs for later triggers.
    control.txFactory = new TxFactory(group[0].modifiedBy, true)
    const emitted = await OnWorkflowRuleMirror(group, control)
    result.push(...emitted)
    control.txes.push(...emitted)
  }
  return result.sort((a, b) => a.modifiedOn - b.modifiedOn)
}

describe.each([false, true])('request chronology (allowedLoops=%s)', (withLoops) => {
  const allowedLoops = withLoops ? [{ from: S.done, to: S.inProgress }] : []
  const identityRule = rule({
    forwardMap: { [S.review]: S.review, [S.done]: S.done, [S.inProgress]: S.inProgress },
    allowedLoops
  })

  it.each(DISPATCH_ORDERS)('evaluates three moves in time order for dispatch %s,%s,%s', async (...order) => {
    const request = [
      updateTx(S.review, { modifiedBy: SOC_MEMBER, modifiedOn: 1001 }),
      updateTx(S.done, { modifiedBy: SOC_ADMIN, modifiedOn: 1002 }),
      updateTx(S.inProgress, { modifiedBy: core.account.System, modifiedOn: 1003 })
    ]
    const emitted = await dispatchRequest(
      request,
      order.map((i) => [request[i]]),
      {
        issues: linkedPair(),
        rules: [identityRule]
      }
    )
    const legal = withLoops ? request : request.slice(0, 2)
    expect(
      emitted.map((tx) => ({
        status: tx.operations.status,
        modifiedOn: tx.modifiedOn,
        modifiedBy: tx.modifiedBy
      }))
    ).toEqual(
      legal.map((tx) => ({
        status: tx.operations.status,
        modifiedOn: tx.modifiedOn,
        modifiedBy: tx.modifiedBy
      }))
    )
    expect(emitted.every((tx) => tx.space === core.space.DerivedTx && tx.objectId === 'issue:b1')).toBe(true)
  })

  describe.each([
    {
      name: 'newer no-op against persisted status',
      base: S.inProgress,
      targets: [S.done, S.inProgress],
      legal: [S.done, S.inProgress],
      withoutLoops: [S.done]
    },
    {
      name: 'older refused against persisted status',
      base: S.done,
      targets: [S.review, S.inProgress],
      legal: [S.inProgress],
      withoutLoops: []
    },
    {
      name: 'newer refused against persisted status',
      base: S.done,
      targets: [S.inProgress, S.review],
      legal: [S.inProgress, S.review],
      withoutLoops: []
    }
  ])('$name', ({ base, targets, legal, withoutLoops }) => {
    it.each([
      [0, 1],
      [1, 0]
    ])('evaluates both candidates for dispatch %s,%s', async (first, second) => {
      const request = targets.map((status, i) =>
        updateTx(status, {
          modifiedOn: 1001 + i,
          modifiedBy: i === 0 ? SOC_ADMIN : SOC_MEMBER
        })
      )
      const emitted = await dispatchRequest(request, [[request[first]], [request[second]]], {
        issues: linkedPair({ status: base }),
        rules: [identityRule]
      })
      expect(emitted.map((tx) => tx.operations.status)).toEqual(withLoops ? legal : withoutLoops)
      for (const tx of emitted) {
        const source = request.find((candidate) => candidate.modifiedOn === tx.modifiedOn)
        expect(tx.modifiedBy).toBe(source?.modifiedBy)
      }
    })
  })
})

describe('request chronology ties and authorization', () => {
  it('retries the complete request in a later group after evaluation throws', async () => {
    const request = [
      updateTx(S.inProgress, { modifiedBy: SOC_MEMBER, modifiedOn: 1001 }),
      updateTx(S.review, { modifiedBy: SOC_ADMIN, modifiedOn: 1002 })
    ]
    const control = makeControl({ issues: linkedPair(), rules: [rule()], controlTxes: request })
    const findAll = control.findAll.getMockImplementation()
    control.findAll.mockImplementation(async (...args: unknown[]) => {
      // Fail on the second source lookup, after the first mirror is queued.
      if (
        args[1] === tracker.class.Issue &&
        (args[2] as Any)._id === 'issue:a1' &&
        control.txFactory.createTxUpdateDoc.mock.calls.length === 1
      ) {
        throw new Error('source lookup failed')
      }
      return await findAll(...args)
    })
    jest.spyOn(control.txFactory, 'createTxUpdateDoc')

    await expect(OnWorkflowRuleMirror([request[0]], control)).rejects.toThrow('source lookup failed')
    expect(control.txFactory.createTxUpdateDoc).toHaveBeenCalledTimes(1)
    control.findAll.mockImplementation(findAll)

    const emitted = await OnWorkflowRuleMirror([request[1]], control)
    expect(
      emitted.map((tx) => ({
        status: tx.operations.status,
        modifiedOn: tx.modifiedOn,
        modifiedBy: tx.modifiedBy
      }))
    ).toEqual([
      { status: S.inProgress, modifiedOn: 1001, modifiedBy: SOC_MEMBER },
      { status: S.done, modifiedOn: 1002, modifiedBy: SOC_ADMIN }
    ])
    request.push(...emitted)
    expect(await OnWorkflowRuleMirror([request[0]], control)).toEqual([])
  })

  it('emits each interleaved request exactly once across multiple actor groups on a shared session', async () => {
    const contextCache = new Map<string, unknown>()
    const controls = [0, 1].map((i) =>
      makeControl({
        issues: linkedPair(),
        rules: [rule()],
        contextCache,
        controlTxes: [
          updateTx(S.inProgress, { modifiedBy: SOC_MEMBER, modifiedOn: 1001 + i * 10 }),
          updateTx(S.review, { modifiedBy: SOC_ADMIN, modifiedOn: 1002 + i * 10 })
        ]
      })
    )
    const requests = controls.map((control) => [...control.txes])
    const emitted: Any[][] = [[], []]

    // Both first groups enter before either completes, then the second
    // groups revisit their own arrays with the other request in between.
    for (let group = 0; group < 2; group++) {
      const results = await Promise.all(
        controls.map(async (control, i) => {
          control.txFactory = new TxFactory(requests[i][group].modifiedBy, true)
          return await OnWorkflowRuleMirror([requests[i][group]], control)
        })
      )
      results.forEach((result, i) => {
        if (group === 1) expect(result).toEqual([])
        emitted[i].push(...result)
        controls[i].txes.push(...result)
      })
    }

    emitted.forEach((result, i) => {
      expect(
        result.map((tx) => ({
          status: tx.operations.status,
          modifiedOn: tx.modifiedOn,
          modifiedBy: tx.modifiedBy
        }))
      ).toEqual([
        { status: S.inProgress, modifiedOn: 1001 + i * 10, modifiedBy: SOC_MEMBER },
        { status: S.done, modifiedOn: 1002 + i * 10, modifiedBy: SOC_ADMIN }
      ])
    })
  })

  it('evaluates the request only once even when every move is refused or a no-op', async () => {
    const request = [
      updateTx(S.review, { modifiedBy: SOC_ADMIN, modifiedOn: 1001 }),
      updateTx(S.done, { modifiedBy: SOC_MEMBER, modifiedOn: 1002 })
    ]
    const control = makeControl({
      issues: linkedPair({ status: S.done }),
      rules: [rule({ forwardMap: { [S.review]: S.review, [S.done]: S.done } })],
      controlTxes: request
    })
    expect(await OnWorkflowRuleMirror([request[0]], control)).toEqual([])
    expect(control.findAll).toHaveBeenCalled()
    control.findAll.mockClear()
    expect(await OnWorkflowRuleMirror([request[1]], control)).toEqual([])
    expect(control.findAll).not.toHaveBeenCalled()
  })

  it.each(DISPATCH_ORDERS)('breaks equal timestamps by request order for dispatch %s,%s,%s', async (...order) => {
    const request = [
      updateTx(S.review, { modifiedBy: SOC_MEMBER }),
      updateTx(S.done, { modifiedBy: SOC_ADMIN }),
      updateTx(S.inProgress, { modifiedBy: core.account.System })
    ]
    const r = rule({
      forwardMap: { [S.review]: S.review, [S.done]: S.done, [S.inProgress]: S.inProgress },
      allowedLoops: [{ from: S.done, to: S.inProgress }]
    })
    for (const txes of [request, [...request].reverse()]) {
      const emitted = await dispatchRequest(
        txes,
        order.map((i) => [request[i]]),
        {
          issues: linkedPair(),
          rules: [r]
        }
      )
      const legal = txes === request ? [S.review, S.done, S.inProgress] : [S.inProgress, S.done]
      expect(emitted.map((tx) => tx.operations.status)).toEqual(legal)
      expect(emitted.map((tx) => tx.modifiedBy)).toEqual(txes.slice(0, legal.length).map((tx) => tx.modifiedBy))
      expect(emitted.every((tx) => tx.modifiedOn === 1000)).toBe(true)
    }
  })

  it.each([
    [0, 1],
    [1, 0]
  ])('uses each source actor for authorization in dispatch %s,%s', async (first, second) => {
    const request = [
      updateTx(S.review, { modifiedBy: SOC_OUTSIDER, modifiedOn: 1001 }),
      updateTx(S.inProgress, { modifiedBy: SOC_MEMBER, modifiedOn: 1002 })
    ]
    const emitted = await dispatchRequest(request, [[request[first]], [request[second]]], {
      issues: linkedPair(),
      rules: [rule()]
    })
    expect(emitted).toHaveLength(1)
    expect(emitted[0]).toMatchObject({
      operations: { status: S.inProgress },
      modifiedBy: SOC_MEMBER,
      modifiedOn: 1002
    })
  })
})

describe('OnWorkflowRuleMirror', () => {
  it('mirrors a status change to the counterpart on the linked project', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)

    expect(res).toHaveLength(1)
    expect(res[0]).toMatchObject({
      objectId: 'issue:b1',
      operations: { status: S.done }
    })
  })

  it('skips updates whose own space is DerivedTx so a mirror cannot cascade', async () => {
    const control = makeControl({ issues: linkedPair(), rules: [rule()] })

    const derived = updateTx(S.review, { space: core.space.DerivedTx })
    const res = await OnWorkflowRuleMirror([derived], control)

    expect(res).toHaveLength(0)
  })

  it('skips a rule whose stored shape is malformed and keeps processing the rest', async () => {
    const bad = rule({ _id: 'rule:bad', forwardMap: null as any })
    const good = rule({ _id: 'rule:good', forwardMap: { [S.review]: S.done } })
    const control = makeControl({ issues: linkedPair(), rules: [bad, good] })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(1)
    expect(res[0]).toMatchObject({ operations: { status: S.done } })
  })

  it('ignores inherited forwardMap keys (prototype pollution guard)', async () => {
    const r = rule({ forwardMap: Object.create({ constructor: 'status:injected' }) })
    r.forwardMap[S.review] = S.done
    const control = makeControl({ issues: linkedPair(), rules: [r] })

    // A real tracker never emits status 'constructor', but if it did, the
    // trigger must not reach the inherited key and write 'status:injected'.
    const res = await OnWorkflowRuleMirror([updateTx('constructor')], control)
    expect(res).toHaveLength(0)
  })

  it('refuses to mirror when the counterpart TaskType is unknown', async () => {
    const control = makeControl({
      issues: linkedPair({ kind: 'task-type:gone' }),
      rules: [rule()],
      taskTypes: [] // missing on purpose
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(0)
  })

  it('treats an ambiguous subIssue counterpart as absence', async () => {
    const control = makeControl({
      issues: [
        issue({ _id: 'issue:a1' }),
        issue({ _id: 'issue:b1', space: PROJ_B, attachedTo: 'issue:a1' }),
        issue({ _id: 'issue:b2', space: PROJ_B, attachedTo: 'issue:a1' })
      ],
      rules: [rule()]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(0)
  })

  it('allows a backward move only when it matches an allowedLoops entry', async () => {
    const r = rule({
      forwardMap: { [S.review]: S.inProgress },
      allowedLoops: [{ from: S.review, to: S.inProgress }]
    })
    const control = makeControl({
      issues: linkedPair({ status: S.review }),
      rules: [r]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(1)
    expect(res[0]).toMatchObject({ operations: { status: S.inProgress } })
  })

  it('blocks a backward move when no allowedLoops entry matches', async () => {
    const r = rule({ forwardMap: { [S.review]: S.inProgress } })
    const control = makeControl({
      issues: linkedPair({ status: S.review }),
      rules: [r]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(0)
  })

  it('pending map blocks a regression across two source transactions on one counterpart', async () => {
    // Two source transactions on the same source issue in one invocation,
    // the first maps the counterpart to Done, the second to InProgress.
    // Against the persisted Backlog both would pass. With the pending map,
    // the second read sees the queued Done and the backward move is blocked.
    const r1 = rule({ _id: 'rule:to-done', forwardMap: { [S.review]: S.done } })
    const r2 = rule({ _id: 'rule:to-ip', forwardMap: { [S.todo]: S.inProgress } })
    const control = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r1, r2]
    })

    const txA = updateTx(S.review, { modifiedOn: 1000 })
    const txB = updateTx(S.todo, { modifiedOn: 1001 })
    const res = await OnWorkflowRuleMirror([txA, txB], control)
    expect(res).toHaveLength(1)
    expect(res[0]).toMatchObject({ operations: { status: S.done } })
  })

  it('batches two rules on one source and pending map blocks the second regression', async () => {
    // Two rules both triggered by one source status change, mapping the
    // same counterpart to Done then to InProgress. Without the pending
    // map both read the stale Backlog and both pass. With it, the second
    // sees the queued Done and the InProgress move is blocked.
    const r1 = rule({ _id: 'rule:to-done', forwardMap: { [S.review]: S.done } })
    const r2 = rule({ _id: 'rule:to-ip', forwardMap: { [S.review]: S.inProgress } })
    const control = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r1, r2]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(1)
    expect(res[0]).toMatchObject({ operations: { status: S.done } })
  })

  it('fails closed when the acting account cannot be resolved', async () => {
    const control = makeControl({ issues: linkedPair(), rules: [rule()] })
    // 'social:ghost' is not in the socialStringsToUsers map.
    const res = await OnWorkflowRuleMirror([updateTx(S.review, { modifiedBy: 'social:ghost' })], control)
    expect(res).toHaveLength(0)
  })

  it('allows a mirror authored by the system account even without a resolvable session', async () => {
    const control = makeControl({ issues: linkedPair(), rules: [rule()] })
    // core.account.System is not present in socialStringsToUsers; the
    // explicit modifiedBy check must allow this write anyway.
    const tx = updateTx(S.review, { modifiedBy: core.account.System })
    const res = await OnWorkflowRuleMirror([tx], control)
    expect(res).toHaveLength(1)
  })

  it('refuses to mirror when the acting user is not authorized on the target project', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      projects: [project({ members: [], owners: [] })]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review, { modifiedBy: SOC_OUTSIDER })], control)
    expect(res).toHaveLength(0)
  })

  it('allows the mirror when the acting user is an Admin even without membership', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      projects: [project({ members: [], owners: [] })]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review, { modifiedBy: SOC_ADMIN })], control)
    expect(res).toHaveLength(1)
  })

  it('refuses to mirror onto an archived target project', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      projects: [project({ archived: true })]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(0)
  })

  it.each([{ archived: 'false' }, { archived: 1 }, { archived: null }])(
    'allows a mirror when the target archived field is not strictly boolean true ($archived)',
    async ({ archived }) => {
      const control = makeControl({
        issues: linkedPair(),
        rules: [rule()],
        projects: [project({ archived })]
      })

      const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
      expect(res).toHaveLength(1)
      expect(res[0]).toMatchObject({ objectId: 'issue:b1', operations: { status: S.done } })
    }
  )

  it('refuses to mirror onto an archived target even for an Admin', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      projects: [project({ archived: true })]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review, { modifiedBy: SOC_ADMIN })], control)
    expect(res).toHaveLength(0)
  })

  it('refuses to mirror onto an archived target even for the system account', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      projects: [project({ archived: true })]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review, { modifiedBy: core.account.System })], control)
    expect(res).toHaveLength(0)
  })

  it('refuses to mirror onto a restricted TypedSpace', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      projects: [project({ restricted: true })]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review, { modifiedBy: SOC_ADMIN })], control)
    expect(res).toHaveLength(0)
  })

  it('is a no-op when the plugin is disabled via PluginConfiguration', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      pluginEnabled: false
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(0)
  })

  it('is a no-op when no PluginConfiguration row exists (fail closed)', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      pluginConfigs: [] // no row at all - matches a workspace that never opted in
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(0)
  })

  it('is a no-op when more than one PluginConfiguration row is present', async () => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      pluginConfigs: [
        { _id: 'pc:1', _class: core.class.PluginConfiguration, pluginId: workflowRulesId, enabled: true },
        { _id: 'pc:2', _class: core.class.PluginConfiguration, pluginId: workflowRulesId, enabled: true }
      ]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(0)
  })

  it.each([
    { enabled: 'yes' },
    { enabled: 'true' },
    { enabled: 1 },
    { enabled: 0 },
    { enabled: '' },
    { enabled: {} },
    { enabled: [] },
    { enabled: null },
    { enabled: undefined }
  ])('is a no-op when the enabled field is not strictly boolean true ($enabled)', async ({ enabled }) => {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      pluginConfigs: [{ _id: 'pc:1', _class: core.class.PluginConfiguration, pluginId: workflowRulesId, enabled }]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(0)
  })

  it('cross-group dispatcher scenario: without allowedLoops, both orderings end at Done (older move kept, newer blocked after it)', async () => {
    // The complete request includes an unmapped move and two mapped
    // moves in different actor groups. Time order applies Done@1001,
    // then refuses InProgress@1002, regardless of which group is visited.
    const r = rule({
      forwardMap: { [S.review]: S.done, [S.inProgress]: S.inProgress }
    })
    const sharedCache = new Map<string, any>()
    const sharedTxes: any[] = []

    const txA1 = updateTx('status:unmapped', {
      modifiedBy: SOC_MEMBER,
      modifiedOn: 1000
    })
    const txA2 = updateTx(S.inProgress, {
      modifiedBy: SOC_MEMBER,
      modifiedOn: 1002
    })
    const txB = updateTx(S.review, {
      modifiedBy: SOC_ADMIN,
      modifiedOn: 1001
    })

    sharedTxes.push(txA1, txA2, txB)

    // Group-A-first
    const ctrlA1 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache,
      controlTxes: sharedTxes
    })
    const resA = await OnWorkflowRuleMirror([txA1, txA2], ctrlA1)
    const ctrlB1 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache,
      controlTxes: sharedTxes
    })
    const resB = await OnWorkflowRuleMirror([txB], ctrlB1)
    const combined = [...resA, ...resB].sort((a: any, b: any) => a.modifiedOn - b.modifiedOn)
    expect(resB).toEqual([])
    expect(combined).toHaveLength(1)
    expect(combined[0]).toMatchObject({ operations: { status: S.done }, modifiedOn: 1001, modifiedBy: SOC_ADMIN })

    // Group-B-first
    const sharedCache2 = new Map<string, any>()
    const sharedTxes2 = [txA1, txA2, txB]
    const ctrlB2 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache2,
      controlTxes: sharedTxes2
    })
    const resB2 = await OnWorkflowRuleMirror([txB], ctrlB2)
    const ctrlA2 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache2,
      controlTxes: sharedTxes2
    })
    const resA2 = await OnWorkflowRuleMirror([txA1, txA2], ctrlA2)
    const combined2 = [...resB2, ...resA2].sort((a: any, b: any) => a.modifiedOn - b.modifiedOn)
    expect(resA2).toEqual([])
    expect(combined2).toHaveLength(1)
    expect(combined2[0]).toMatchObject({ operations: { status: S.done } })
  })

  it('cross-group dispatcher scenario WITH allowedLoops: both orderings agree on the newer target (InProgress)', async () => {
    // The allowed loop makes both chronological moves legal. The first
    // group visit emits both with their source actors and timestamps.
    const r = rule({
      forwardMap: { [S.review]: S.done, [S.inProgress]: S.inProgress },
      allowedLoops: [{ from: S.done, to: S.inProgress }]
    })
    const txA1 = updateTx('status:unmapped', {
      modifiedBy: SOC_MEMBER,
      modifiedOn: 1000
    })
    const txA2 = updateTx(S.inProgress, {
      modifiedBy: SOC_MEMBER,
      modifiedOn: 1002
    })
    const txB = updateTx(S.review, {
      modifiedBy: SOC_ADMIN,
      modifiedOn: 1001
    })

    // Group-A-first
    const sharedCache = new Map<string, any>()
    const sharedTxes = [txA1, txA2, txB]
    const ctrlA1 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache,
      controlTxes: sharedTxes
    })
    const resA = await OnWorkflowRuleMirror([txA1, txA2], ctrlA1)
    const ctrlB1 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache,
      controlTxes: sharedTxes
    })
    const resB = await OnWorkflowRuleMirror([txB], ctrlB1)
    const combined = [...resA, ...resB].sort((a: any, b: any) => a.modifiedOn - b.modifiedOn)
    expect(resB).toEqual([])
    expect(combined.map((t: any) => t.operations.status)).toEqual([S.done, S.inProgress])
    expect(combined.map((t: any) => t.modifiedBy)).toEqual([SOC_ADMIN, SOC_MEMBER])
    expect(combined.map((t: any) => t.modifiedOn)).toEqual([1001, 1002])

    // Group-B-first
    const sharedCache2 = new Map<string, any>()
    const sharedTxes2 = [txA1, txA2, txB]
    const ctrlB2 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache2,
      controlTxes: sharedTxes2
    })
    const resB2 = await OnWorkflowRuleMirror([txB], ctrlB2)
    const ctrlA2 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache2,
      controlTxes: sharedTxes2
    })
    const resA2 = await OnWorkflowRuleMirror([txA1, txA2], ctrlA2)
    const combined2 = [...resB2, ...resA2].sort((a: any, b: any) => a.modifiedOn - b.modifiedOn)
    expect(resA2).toEqual([])
    expect(combined2.map((t: any) => t.operations.status)).toEqual([S.done, S.inProgress])
    expect(combined2.map((t: any) => t.modifiedBy)).toEqual([SOC_ADMIN, SOC_MEMBER])
    expect(combined2.map((t: any) => t.modifiedOn)).toEqual([1001, 1002])
  })

  it('evaluates independent control.txes arrays separately (wrapPipeline reuse)', async () => {
    // wrapPipeline reuses one SessionData across successive pipeline.tx()
    // calls, so the contextCache is reused too. The trigger must track
    // each request identity independently, or a mirror queued in request 1
    // would still block an unrelated move in request 2.
    const r = rule({ forwardMap: { [S.review]: S.done, [S.todo]: S.todo } })
    const sharedCache = new Map<string, any>()

    // Request 1: different `txes` array. Queues Done at t=1000.
    const req1Txes = [updateTx(S.review, { modifiedOn: 1000 })]
    const ctrl1 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache,
      controlTxes: req1Txes
    })
    const res1 = await OnWorkflowRuleMirror(req1Txes, ctrl1)
    expect(res1).toHaveLength(1)

    // Request 2: NEW complete-request array. A stale processed marker
    // would skip it; stale authorization must not leak across requests.
    const req2Txes = [updateTx(S.todo, { modifiedOn: 500 })]
    const ctrl2 = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r],
      contextCache: sharedCache,
      controlTxes: req2Txes
    })
    const res2 = await OnWorkflowRuleMirror(req2Txes, ctrl2)
    expect(res2).toHaveLength(1)
    expect(res2[0]).toMatchObject({ operations: { status: S.todo } })
  })

  it('sorts input by modifiedOn even when supplied in reverse order', async () => {
    // The dispatcher does not guarantee the order of transactions inside
    // one group. The trigger must sort by modifiedOn itself so the pending
    // map reflects causal order.
    const r1 = rule({ _id: 'rule:to-done', forwardMap: { [S.review]: S.done } })
    const r2 = rule({ _id: 'rule:to-ip', forwardMap: { [S.todo]: S.inProgress } })
    const control = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [r1, r2]
    })

    // Supplied in reverse (t=1001 then t=1000). If the trigger used the
    // supplied order, the InProgress move would be queued first and the
    // Done move would then be refused as a forward move over InProgress -
    // wrong answer. Sorted by modifiedOn, Done lands first and InProgress
    // is refused as the backward move.
    const txLater = updateTx(S.todo, { modifiedOn: 1001 })
    const txEarlier = updateTx(S.review, { modifiedOn: 1000 })
    const res = await OnWorkflowRuleMirror([txLater, txEarlier], control)
    expect(res).toHaveLength(1)
    expect(res[0]).toMatchObject({ operations: { status: S.done } })
  })

  it('reciprocal non-convergent rules terminate because the mirror is a DerivedTx', async () => {
    // A->B maps review -> done, B->A maps done -> review. Without the
    // DerivedTx-space check, the mirror onto B would fire the trigger on
    // the mirror onto A and back forever. The fixture is deliberately
    // generous so every OTHER guard would pass on a replay: Project A
    // exists with SOC_MEMBER in members, the txFactory stamps
    // modifiedBy = SOC_MEMBER on derived outputs, and the counterpart
    // resolver has a valid parentIssue path. The ONLY thing that stops
    // the loop is the DerivedTx-space short circuit.
    const forward = rule({ _id: 'rule:a-to-b', forwardMap: { [S.review]: S.done } })
    const reverse = rule({
      _id: 'rule:b-to-a',
      space: PROJ_B,
      linkedProject: PROJ_A,
      linkKind: 'parentIssue',
      forwardMap: { [S.done]: S.review }
    })
    const control = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [forward, reverse],
      // Both target projects exist with SOC_MEMBER membership so authz
      // on the replay would otherwise succeed.
      projects: [projectA(), project()]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(1)
    expect(res[0]).toMatchObject({ operations: { status: S.done } })
    // Replay the derived output through the trigger. Only the DerivedTx
    // space short-circuit should stop it; everything else is set up to
    // pass.
    const replay = await OnWorkflowRuleMirror(res, control)
    expect(replay).toHaveLength(0)

    // Sanity: if we strip the DerivedTx space from the "mirror" and
    // feed it as if it were an ordinary user write, the reverse rule
    // DOES fire. That proves the fixture would otherwise cascade and
    // the only reason it does not is the trigger's own DerivedTx check.
    const asOrdinary = res.map((t: any) => ({ ...t, space: core.space.Tx }))
    const sharedCache = new Map<string, any>()
    const freshCtrl = makeControl({
      issues: linkedPair({ status: S.backlog }),
      rules: [forward, reverse],
      projects: [projectA(), project()],
      contextCache: sharedCache
    })
    const forcedReplay = await OnWorkflowRuleMirror(asOrdinary, freshCtrl)
    expect(forcedReplay).toHaveLength(1)
  })

  it('an allowedLoops entry naming a status not in the TaskType is still blocked', async () => {
    // Rank check runs before loop allow-list, so an attacker-authored
    // loop pointing at a stale or foreign status does not wave the move.
    const unknown = 'status:unknown-to-task-type' as any
    const r = rule({
      forwardMap: { [S.review]: unknown },
      allowedLoops: [{ from: S.review, to: unknown }]
    })
    const control = makeControl({
      issues: linkedPair({ status: S.review }),
      rules: [r]
    })

    const res = await OnWorkflowRuleMirror([updateTx(S.review)], control)
    expect(res).toHaveLength(0)
  })
})

describe('isValidRule', () => {
  it('accepts a well-formed rule', () => {
    expect(isValidRule(rule() as any)).toBe(true)
  })

  it('rejects unknown linkKind', () => {
    expect(isValidRule(rule({ linkKind: 'bogus' }) as any)).toBe(false)
  })

  it('rejects null forwardMap', () => {
    expect(isValidRule(rule({ forwardMap: null }) as any)).toBe(false)
  })

  it('rejects array forwardMap (object shape expected)', () => {
    expect(isValidRule(rule({ forwardMap: [] as any }) as any)).toBe(false)
  })

  it('rejects a mapping value that is not a non-empty string', () => {
    expect(isValidRule(rule({ forwardMap: { [S.review]: 42 as any } }) as any)).toBe(false)
    expect(isValidRule(rule({ forwardMap: { [S.review]: '' } }) as any)).toBe(false)
  })

  it('rejects malformed allowedLoops', () => {
    expect(isValidRule(rule({ allowedLoops: [{ from: '', to: S.inProgress }] as any }) as any)).toBe(false)
    expect(isValidRule(rule({ allowedLoops: [{ to: S.inProgress }] as any }) as any)).toBe(false)
    expect(isValidRule(rule({ allowedLoops: 'nope' as any }) as any)).toBe(false)
  })

  it('rejects malformed autoCreate.triggerStatuses', () => {
    expect(isValidRule(rule({ autoCreate: { triggerStatuses: ['', S.review] } as any }) as any)).toBe(false)
  })

  it('accepts an empty autoCreate.triggerStatuses', () => {
    expect(isValidRule(rule({ autoCreate: { triggerStatuses: [] } as any }) as any)).toBe(true)
  })
})

describe('rev-6: guest-class roles refused', () => {
  const guestAcc = 'acc-guest' as AccountUuid
  const socGuest = 'social:guest'

  function makeGuestControl (role: AccountRole): any {
    const control = makeControl({
      issues: linkedPair(),
      rules: [rule()],
      projects: [project({ members: [guestAcc], owners: [] })]
    })
    // Rewire the social map to put the guest social id in with the
    // requested role, same shape the resolver produces.
    control.ctx.contextData.socialStringsToUsers.set(socGuest, { accontUuid: guestAcc, role })
    return control
  }

  it.each([AccountRole.Guest, AccountRole.DocGuest, AccountRole.ReadOnlyGuest])(
    'refuses a mirror authored by a below-User role (%s) even when the actor is a project member',
    async (role) => {
      const control = makeGuestControl(role)
      const res = await OnWorkflowRuleMirror([updateTx(S.review, { modifiedBy: socGuest })], control)
      expect(res).toHaveLength(0)
    }
  )

  it('still allows a User role on the same membership', async () => {
    // Positive control: with role = User, the fixture would emit. This
    // distinguishes the role-based refusal from a membership-based
    // refusal.
    const control = makeGuestControl(AccountRole.User)
    const res = await OnWorkflowRuleMirror([updateTx(S.review, { modifiedBy: socGuest })], control)
    expect(res).toHaveLength(1)
  })
})

describe('rev-6: TxApplyIf match guards cross-request concurrency', () => {
  it('emits an outer TxApplyIf whose match asserts the live counterpart status', async () => {
    const control = makeControl({ issues: linkedPair(), rules: [rule()] })
    const raw = await rawEmit([updateTx(S.review)], control)
    expect(raw).toHaveLength(1)
    const wrapper = raw[0]
    expect(wrapper._class).toBe(core.class.TxApplyIf)
    // One match, keyed to counterpart identity + live status (`backlog`
    // is the fixture's persisted starting status, which is what the
    // trigger evaluated against).
    expect(wrapper.match).toHaveLength(1)
    expect(wrapper.match[0]).toEqual({
      _class: tracker.class.Issue,
      query: { _id: 'issue:b1', status: S.backlog }
    })
    // Inner tx is the actual update, and it carries DerivedTx space so
    // the cascade guard still catches it when it circles back.
    const inner = wrapper.txes[0]
    expect(inner._class).toBe(core.class.TxUpdateDoc)
    expect(inner.space).toBe(core.space.DerivedTx)
    expect(inner.operations).toEqual({ status: S.done })
    expect(inner.objectId).toBe('issue:b1')
  })

  it('refuses to emit a derived update whose match would be stale (counterpart advanced by a concurrent request)', async () => {
    // Simulate what a concurrent request would have left on disk: the
    // counterpart has already moved to Done, but the current request
    // evaluated under the old Backlog status. The pending-status map
    // starts from the LIVE persisted status, so a refreshed read picks
    // the new value and the regression guard handles the conflict.
    //
    // Here we show the stronger invariant: the emitted TxApplyIf match
    // encodes the status we READ from storage. If disk has moved on,
    // the server-side TxApplyIf drops the tx on evaluation; the test
    // asserts the match equals what the trigger read, not what disk
    // might advance to after the emit.
    const control = makeControl({
      issues: [
        issue({ _id: 'issue:a1' }),
        // Counterpart is already at InProgress, as if a parallel request
        // advanced it between the sweeper read and our emit.
        issue({ _id: 'issue:b1', space: PROJ_B, attachedTo: 'issue:a1', status: S.inProgress })
      ],
      rules: [rule()]
    })
    const raw = await rawEmit([updateTx(S.review)], control)
    expect(raw).toHaveLength(1)
    const wrapper = raw[0]
    // Match carries the LIVE status we evaluated against, not the old
    // backlog default. The server's TxApplyIf evaluator will compare
    // this to the actual disk state at apply time, so if someone else
    // moves the counterpart between here and the apply, the tx is
    // dropped rather than overwriting their work.
    expect(wrapper.match[0].query).toEqual({ _id: 'issue:b1', status: S.inProgress })
  })

  it('match stays on the pending status after an earlier mirror in the same request moved the counterpart', async () => {
    // Two source txes in one request, both targeting the same
    // counterpart through the same rule. The first emits a mirror to
    // `done`; the second must not re-assert that counterpart status
    // equals its original `backlog` - after the first emit, the pending
    // status in the trigger's map is `done`. The second emit's match
    // must therefore be `{ status: done }`, not `{ status: backlog }`.
    const chainRule = rule({
      forwardMap: { [S.review]: S.done, [S.inProgress]: S.inProgress },
      allowedLoops: [{ from: S.done, to: S.inProgress }]
    })
    const control = makeControl({ issues: linkedPair(), rules: [chainRule] })
    const request = [updateTx(S.review, { modifiedOn: 1001 }), updateTx(S.inProgress, { modifiedOn: 1002 })]
    const raw = await rawEmit(request, { ...control, txes: request })
    expect(raw).toHaveLength(2)
    expect(raw[0].match[0].query).toEqual({ _id: 'issue:b1', status: S.backlog })
    expect(raw[1].match[0].query).toEqual({ _id: 'issue:b1', status: S.done })
  })
})

describe('rev-8: TxApplyIf predicate runs through the real ApplyTxMiddleware', () => {
  // Rev-7's suite used `applyWrapper`, a hand-written shadow of the
  // middleware's `verifyApplyIf` rules. Michael flagged that the shadow
  // diverged from the real middleware on the missing-scope case (shadow
  // returned failure, middleware short-circuits to pass) and never
  // exercised overlapping applies.
  //
  // Rev-8 builds `ApplyTxMiddleware` directly with a stub `next` that
  // owns the in-memory `issues` array. The middleware's own
  // `verifyApplyIf` evaluates `match` through `next.findAll` and its
  // Promise-map serializes same-scope applies. Tests assert against the
  // real code path:
  //  - a wrapper with `scope == null` is passed through unchanged (the
  //    exact short-circuit at `applyTx.ts:49`); the control case below
  //    proves it, confirming why rev-7's fix was needed in the first
  //    place.
  //  - a wrapper with a non-null scope runs `match` via `findAll` on
  //    the live `issues` array and only applies the inner tx when every
  //    match clause matches; otherwise the result is `{success:false}`.
  //  - two overlapping applies against the same scope serialize through
  //    the middleware's Promise map; the stale second one rejects.

  type ApplyRow = { success: boolean, serverTime?: number } | Record<string, never>

  /**
   * Build a real ApplyTxMiddleware over the given in-memory `issues`.
   * The `next` stub owns the array: it serves `findAll` for the match
   * clauses and applies inner TxUpdateDocs by mutating the row in
   * place. A microtask-await inside `next.tx` widens the overlap
   * window so same-scope serialization is observable.
   */
  async function makeRealApplyMw (issues: Any[]): Promise<{ mw: Any, ctx: MeasureMetricsContext }> {
    const ctx = new MeasureMetricsContext('workflow-rules-test', {})

    const next: Any = {
      findAll: async (_c: Any, _class: string, query: Any) => {
        return issues.filter((i) => {
          if ((i as any)._class !== _class) return false
          for (const [k, v] of Object.entries(query)) {
            if ((i as any)[k] !== v) return false
          }
          return true
        })
      },
      tx: async (_c: Any, txes: Any[]) => {
        // Yield so two parallel `mw.tx` invocations overlap at the
        // scopes Promise map rather than running serially by accident.
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        for (const t of txes) {
          const row = issues.find((i) => (i as any)._id === t.objectId)
          if (row != null) Object.assign(row, t.operations ?? {})
        }
        return {}
      },
      groupBy: async () => new Map(),
      searchFulltext: async () => ({ docs: [] }),
      handleBroadcast: async () => {},
      loadModel: async () => [],
      domainRequest: async (_c: Any, d: Any) => ({ domain: d, value: null }),
      closeSession: async () => {},
      close: async () => {}
    }

    // `isDerived(child, parent)` must say TxApplyIf-shaped txes ARE
    // derived from core.class.TxApplyIf. Our fixtures stamp the class
    // directly, so equality is sufficient.
    const context: Any = {
      workspace: {},
      hierarchy: { isDerived: (a: string, b: string) => a === b },
      modelDb: { findAllSync: () => [] },
      branding: null,
      contextVars: {}
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mw = await ApplyTxMiddleware.create(ctx, context as any, next as any)
    return { mw, ctx }
  }

  // Normalize mw.tx() results to a boolean "did the wrapped apply run".
  // `tx` returns either the single TxApplyResult or an array; search for
  // a TxApplyResult-shaped entry (`success` key present).
  function didApply (res: Any): boolean {
    if (res == null) return false
    const arr = Array.isArray(res) ? res : [res]
    for (const r of arr) {
      if (r != null && typeof (r as ApplyRow).success === 'boolean') {
        return (r as ApplyRow).success
      }
    }
    return false
  }

  it('emitted wrapper carries a per-target scope so verifyApplyIf actually runs', async () => {
    const control = makeControl({ issues: linkedPair(), rules: [rule()] })
    const raw = await rawEmit([updateTx(S.review)], control)
    expect(raw).toHaveLength(1)
    // A non-null scope is what gates `verifyApplyIf` in ApplyTxMiddleware
    // (`applyIf.scope != null ? await this.verifyApplyIf(...) : passed:true`).
    // Rev-6 shipped `undefined`; rev-7 pins it to the target identity.
    expect(raw[0].scope).toBe('workflow-rules.mirror:issue:b1')
  })

  it('independent targets get distinct scope keys (no serialization on different targets)', async () => {
    const issues = [
      issue({ _id: 'issue:a1' }),
      issue({ _id: 'issue:b1', space: PROJ_B, attachedTo: 'issue:a1' }),
      issue({ _id: 'issue:a2' }),
      issue({ _id: 'issue:b2', space: PROJ_B, attachedTo: 'issue:a2' })
    ]
    const control = makeControl({ issues, rules: [rule()] })
    const request = [
      updateTx(S.review, { objectId: 'issue:a1', modifiedOn: 1001 }),
      updateTx(S.review, { objectId: 'issue:a2', modifiedOn: 1002 })
    ]
    const raw = await rawEmit(request, { ...control, txes: request })
    expect(raw).toHaveLength(2)
    expect(raw[0].scope).toBe('workflow-rules.mirror:issue:b1')
    expect(raw[1].scope).toBe('workflow-rules.mirror:issue:b2')
    // Different scopes - the real middleware would not block these at
    // the scopes Promise map. The test proves the key is per-counterpart.
    expect(raw[0].scope).not.toBe(raw[1].scope)
  })

  it('stale mirror is rejected by the real middleware when the counterpart has moved', async () => {
    // One request moves source A1 -> Review; another parallel request
    // already moved counterpart B1 from Backlog to Done between the
    // sweeper read and the apply. The wrapper's match says
    // `{status: backlog}`; the stored row says `status: done`; the real
    // ApplyTxMiddleware must drop the inner tx and the row must still
    // hold `done`.
    const issues = linkedPair()
    const control = makeControl({ issues, rules: [rule()] })
    const raw = await rawEmit([updateTx(S.review)], control)
    expect(raw).toHaveLength(1)
    const wrapper = raw[0]

    // Simulate a parallel request that advanced the counterpart before
    // our wrapper's apply reaches the middleware.
    const b1 = issues.find((i) => i._id === 'issue:b1') as any
    b1.status = S.done

    const { mw, ctx } = await makeRealApplyMw(issues)
    const result = await mw.tx(ctx, [wrapper])
    expect(didApply(result)).toBe(false)
    // Counterpart still holds what the parallel request wrote; the
    // stale mirror did not overwrite it.
    expect(b1.status).toBe(S.done)
  })

  it('two chained mirrors in one request: first applies via middleware, the second sees the post-apply state', async () => {
    const chainRule = rule({
      forwardMap: { [S.review]: S.done, [S.inProgress]: S.inProgress },
      allowedLoops: [{ from: S.done, to: S.inProgress }]
    })
    const issues = linkedPair()
    const control = makeControl({ issues, rules: [chainRule] })
    const request = [updateTx(S.review, { modifiedOn: 1001 }), updateTx(S.inProgress, { modifiedOn: 1002 })]
    const raw = await rawEmit(request, { ...control, txes: request })
    expect(raw).toHaveLength(2)

    const b1 = issues.find((i) => i._id === 'issue:b1') as any
    expect(b1.status).toBe(S.backlog)
    expect(raw[0].scope).toBe(raw[1].scope)

    // Hand both wrappers to the real middleware in a single tx call.
    // The middleware processes TxApplyIf entries one at a time, so the
    // first's inner tx mutates B1 to Done before the second's match
    // is checked against the row.
    const { mw, ctx } = await makeRealApplyMw(issues)
    const result = await mw.tx(ctx, raw)
    const arr = Array.isArray(result) ? result : [result]
    const applied = arr.filter((r) => r != null && typeof (r as ApplyRow).success === 'boolean')
    expect(applied.map((r) => (r as ApplyRow).success)).toEqual([true, true])
    expect(b1.status).toBe(S.inProgress)
  })

  it('chained mirrors reject the second apply if an outside writer broke the chain in between', async () => {
    const chainRule = rule({
      forwardMap: { [S.review]: S.done, [S.inProgress]: S.inProgress },
      allowedLoops: [{ from: S.done, to: S.inProgress }]
    })
    const issues = linkedPair()
    const control = makeControl({ issues, rules: [chainRule] })
    const request = [updateTx(S.review, { modifiedOn: 1001 }), updateTx(S.inProgress, { modifiedOn: 1002 })]
    const raw = await rawEmit(request, { ...control, txes: request })
    expect(raw).toHaveLength(2)

    // Build a middleware whose stub `next.tx` flips B1's status to
    // Review after applying the first wrapper's inner update; that
    // simulates an outside writer landing between our two wrappers.
    const b1 = issues.find((i) => i._id === 'issue:b1') as any
    const { mw, ctx } = await makeRealApplyMw(issues)

    const r0 = await mw.tx(ctx, [raw[0]])
    expect(didApply(r0)).toBe(true)
    expect(b1.status).toBe(S.done)

    // Outsider rewrites the counterpart before the second wrapper
    // reaches the middleware.
    b1.status = S.review
    const r1 = await mw.tx(ctx, [raw[1]])
    expect(didApply(r1)).toBe(false)
    expect(b1.status).toBe(S.review)
  })

  it('two overlapping requests: only the first mirror applies, the second is dropped by match', async () => {
    // Michael's suggested regression case. Both requests read the
    // counterpart at Backlog before either applies; the middleware's
    // scope-promise map serializes the same-scope applies so the
    // second one reruns its predicate against the row the first just
    // mutated and must fail.
    const chainRule = rule({
      forwardMap: { [S.review]: S.done, [S.inProgress]: S.inProgress },
      allowedLoops: [{ from: S.done, to: S.inProgress }]
    })
    const issues = linkedPair()
    const control = makeControl({ issues, rules: [chainRule] })
    const [w1] = await rawEmit([updateTx(S.review, { modifiedOn: 1001 })], control)
    const [w2] = await rawEmit([updateTx(S.inProgress, { modifiedOn: 1002 })], control)
    // Both wrappers were rendered against the same Backlog snapshot,
    // so w2's match clause carries `{status: backlog}` the same as w1.
    // Only the first apply can land; the second must reject because
    // b1.status is no longer Backlog by the time the predicate runs.
    expect(w1.scope).toBe(w2.scope)

    const { mw, ctx } = await makeRealApplyMw(issues)
    const [r1, r2] = await Promise.all([mw.tx(ctx, [w1]), mw.tx(ctx, [w2])])
    expect([didApply(r1), didApply(r2)]).toEqual([true, false])
    const b1 = issues.find((i) => i._id === 'issue:b1') as any
    expect(b1.status).toBe(S.done)
  })

  it('control: stripping the scope lets both overlapping applies through (rev-6 regression)', async () => {
    // With `scope: undefined` (the rev-6 shape), ApplyTxMiddleware's
    // `verifyApplyIf` short-circuits at `applyTx.ts:49` and treats the
    // predicate as a pass. Both stale applies win, confirming why
    // rev-7's scope is load-bearing.
    const chainRule = rule({
      forwardMap: { [S.review]: S.done, [S.inProgress]: S.inProgress },
      allowedLoops: [{ from: S.done, to: S.inProgress }]
    })
    const issues = linkedPair()
    const control = makeControl({ issues, rules: [chainRule] })
    const [w1] = await rawEmit([updateTx(S.review, { modifiedOn: 1001 })], control)
    const [w2] = await rawEmit([updateTx(S.inProgress, { modifiedOn: 1002 })], control)
    // Degrade the wrappers to the rev-6 shape.
    const w1no: Any = { ...w1, scope: undefined }
    const w2no: Any = { ...w2, scope: undefined }

    const { mw, ctx } = await makeRealApplyMw(issues)
    const [r1, r2] = await Promise.all([mw.tx(ctx, [w1no]), mw.tx(ctx, [w2no])])
    // Both succeed because the predicate never ran.
    expect([didApply(r1), didApply(r2)]).toEqual([true, true])
  })
})

/**
 * Auto-create path tests. Shape and preconditions mirror the stub's replacement
 * in `tryEmitAutoCreate`. These tests exercise the auto-create branch on its
 * own, without relying on the status-mirror update path. They use a custom
 * `makeAutoControl` that adds mocks for ProjectType, Milestone, and Employee
 * findAll and for `control.apply` (which the sequence allocator calls).
 */

const PROJ_TYPE_B = 'projtype:b'
const TT_ISSUE = 'task-type:issue-b'
const TT_DESC_ISSUE = tracker.descriptors.Issue
const COMP_B_DEFAULT = 'comp:b-default'
const COMP_A_FEATURE = 'comp:a-feature'
const COMP_B_FEATURE = 'comp:b-feature'
const MILESTONE_A = 'milestone:a1'
const MILESTONE_B = 'milestone:b1'
const PERSON_A = 'person:alice' as any
const PERSON_INACTIVE = 'person:inactive' as any

interface AutoWorldOptions extends WorldOptions {
  projectTypes?: Any[]
  milestones?: Any[]
  employees?: Any[]
  // Allow overriding the apply return (defaults: increments `sequence` by 1
  // on the queried project and returns `[{ object: { ...project, sequence: next } }]`).
  applyImpl?: (txes: any[], needResult?: boolean) => Promise<any>
}

function makeAutoControl (opts: AutoWorldOptions = {}): any {
  const base = makeControl(opts)
  const projects = opts.projects ?? [project({ type: PROJ_TYPE_B, identifier: 'BRA', sequence: 10 })]
  const projectTypes = opts.projectTypes ?? [{ _id: PROJ_TYPE_B, _class: task.class.ProjectType, tasks: [TT_ISSUE] }]
  const taskTypes = opts.taskTypes ?? [
    {
      _id: TT_ISSUE,
      _class: task.class.TaskType,
      descriptor: TT_DESC_ISSUE,
      statuses: [S.backlog, S.todo, S.inProgress, S.review, S.done]
    }
  ]
  const milestones = opts.milestones ?? [{ _id: MILESTONE_B, _class: tracker.class.Milestone, space: PROJ_B }]
  const employees = opts.employees ?? [{ _id: PERSON_A, _class: contact.mixin.Employee, active: true }]
  // Extend findAll to handle the new classes while preserving defaults.
  const existingFindAll = base.findAll.getMockImplementation()
  base.findAll.mockImplementation(async (_ctx: unknown, _class: Ref<any>, q: any, o?: any) => {
    if (_class === task.class.ProjectType) {
      return projectTypes.filter((p) => q._id === undefined || matches(p._id, q._id))
    }
    if (_class === task.class.TaskType) {
      return taskTypes.filter(
        (t) =>
          (q._id === undefined || matches(t._id, q._id)) &&
          (q.descriptor === undefined || matches(t.descriptor, q.descriptor))
      )
    }
    if (_class === tracker.class.Project) {
      return projects.filter((p) => q._id === undefined || matches(p._id, q._id))
    }
    if (_class === tracker.class.Milestone) {
      return milestones.filter(
        (m) => (q._id === undefined || matches(m._id, q._id)) && (q.space === undefined || matches(m.space, q.space))
      )
    }
    if (_class === contact.mixin.Employee) {
      return employees.filter(
        (e) => (q._id === undefined || matches(e._id, q._id)) && (q.active === undefined || e.active === q.active)
      )
    }
    return existingFindAll(_ctx, _class, q, o)
  })

  base.apply = jest.fn(async (_ctx: unknown, txes: any[], needResult?: boolean) => {
    if (opts.applyImpl !== undefined) return await opts.applyImpl(txes, needResult)
    // Default: sequence $inc on Project returns { object: { ..., sequence: next } }.
    const res: any[] = []
    for (const tx of txes) {
      if (
        tx._class === core.class.TxUpdateDoc &&
        tx.objectClass === tracker.class.Project &&
        tx.operations?.$inc?.sequence != null
      ) {
        const p = projects.find((pp) => pp._id === tx.objectId)
        if (p !== undefined) {
          const delta = tx.operations.$inc.sequence
          p.sequence = (p.sequence ?? 0) + delta
          res.push({ object: { ...p } })
          continue
        }
      }
      res.push({})
    }
    return res
  })
  return base
}

function sourceIssue (over: Any = {}): Any {
  return {
    _id: 'issue:a-source',
    _class: tracker.class.Issue,
    space: PROJ_A,
    kind: 'task-type:a',
    status: S.backlog,
    title: 'Source title',
    description: null,
    priority: IssuePriority.High,
    assignee: null,
    component: null,
    milestone: null,
    dueDate: null,
    attachedTo: tracker.ids.NoParent,
    attachedToClass: tracker.class.Issue,
    collection: 'subIssues',
    parents: [],
    identifier: 'SRC-7',
    ...over
  }
}

function autoRule (over: Any = {}): Any {
  return rule({
    linkKind: 'subIssue',
    forwardMap: { [S.inProgress]: S.inProgress, [S.review]: S.done },
    autoCreate: {
      triggerStatuses: [S.inProgress],
      componentMap: {},
      inherit: []
    },
    ...over
  })
}

function unwrapAutoApplyIf (tx: Any): { apply: Any, create: Any, update: Any } {
  expect(tx._class).toBe(core.class.TxApplyIf)
  const inner: any[] = Array.isArray(tx.txes) ? tx.txes : []
  const create = inner.find((t) => t._class === core.class.TxCreateDoc)
  const update = inner.find((t) => t._class === core.class.TxUpdateDoc)
  return { apply: tx, create, update }
}

describe('auto-create', () => {
  it('emits TxApplyIf with TxCreateDoc on trigger status', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [autoRule()]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(1)
    const { apply, create, update } = unwrapAutoApplyIf(emitted[0])
    expect(apply.scope).toBe(`workflow-rules.auto-create:issue:a-source:${autoRule()._id}`)
    expect(apply.notMatch).toHaveLength(1)
    expect(apply.notMatch[0].query).toMatchObject({
      attachedTo: 'issue:a-source',
      attachedToClass: tracker.class.Issue,
      collection: 'subIssues',
      space: PROJ_B
    })
    expect(create).toBeDefined()
    expect(update).toBeUndefined()
    expect(create.objectSpace).toBe(PROJ_B)
    expect(create.attributes.status).toBe(S.inProgress)
    expect(create.attributes.attachedTo).toBe('issue:a-source')
    expect(create.attributes.number).toBe(11) // sequence was 10, $inc -> 11
    expect(create.attributes.identifier).toBe('BRA-11')
    expect(create.attributes.kind).toBe(TT_ISSUE)
    expect(create.space).toBe(core.space.DerivedTx)
  })

  it('skips when autoCreate absent', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [rule({ forwardMap: { [S.inProgress]: S.inProgress } })]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('skips when newStatus not in triggerStatuses', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [autoRule({ autoCreate: { triggerStatuses: [S.done], componentMap: {}, inherit: [] } })]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('skips when forwardMap has no entry for newStatus', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [
        autoRule({
          forwardMap: { [S.review]: S.done },
          autoCreate: { triggerStatuses: [S.inProgress], componentMap: {}, inherit: [] }
        })
      ]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('refuses when forwardMap owns prototype-chain keys only', async () => {
    const malicious: any = Object.create({ [S.inProgress]: S.inProgress })
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [autoRule({ forwardMap: malicious })]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('skips when componentMap maps source component to null (opt-out)', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue({ component: COMP_A_FEATURE })],
      rules: [
        autoRule({
          autoCreate: {
            triggerStatuses: [S.inProgress],
            componentMap: { [COMP_A_FEATURE]: null },
            inherit: []
          }
        })
      ]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('uses defaultComponent when componentMap misses', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue({ component: COMP_A_FEATURE })],
      rules: [
        autoRule({
          autoCreate: {
            triggerStatuses: [S.inProgress],
            componentMap: {},
            defaultComponent: COMP_B_DEFAULT,
            inherit: []
          }
        })
      ]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(1)
    expect(unwrapAutoApplyIf(emitted[0]).create.attributes.component).toBe(COMP_B_DEFAULT)
  })

  it('honors componentMap entry over defaultComponent', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue({ component: COMP_A_FEATURE })],
      rules: [
        autoRule({
          autoCreate: {
            triggerStatuses: [S.inProgress],
            componentMap: { [COMP_A_FEATURE]: COMP_B_FEATURE },
            defaultComponent: COMP_B_DEFAULT,
            inherit: []
          }
        })
      ]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(1)
    expect(unwrapAutoApplyIf(emitted[0]).create.attributes.component).toBe(COMP_B_FEATURE)
  })

  it('refuses when linked project is archived', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      projects: [project({ type: PROJ_TYPE_B, identifier: 'BRA', sequence: 10, archived: true })],
      rules: [autoRule()]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('refuses when linked project is restricted', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      projects: [project({ type: PROJ_TYPE_B, identifier: 'BRA', sequence: 10, restricted: true })],
      rules: [autoRule()]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('refuses when actor role is below User', async () => {
    const SOC_GUEST = 'social:guest'
    const ACC_GUEST = 'acc-guest' as AccountUuid
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [autoRule()]
    })
    control.ctx.contextData.socialStringsToUsers.set(SOC_GUEST, {
      accontUuid: ACC_GUEST,
      role: AccountRole.Guest
    })
    const emitted = await rawEmit(
      [updateTx(S.inProgress, { objectId: 'issue:a-source', modifiedBy: SOC_GUEST })],
      control
    )
    expect(emitted).toHaveLength(0)
  })

  it('allows system account', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [autoRule()]
    })
    const emitted = await rawEmit(
      [updateTx(S.inProgress, { objectId: 'issue:a-source', modifiedBy: core.account.System })],
      control
    )
    expect(emitted).toHaveLength(1)
  })

  it('skips when target TaskType is missing', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      projectTypes: [{ _id: PROJ_TYPE_B, _class: task.class.ProjectType, tasks: [] }],
      rules: [autoRule()]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('skips when target TaskType statuses do not include the target status', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      taskTypes: [
        {
          _id: TT_ISSUE,
          _class: task.class.TaskType,
          descriptor: TT_DESC_ISSUE,
          statuses: [S.backlog, S.todo]
        }
      ],
      rules: [autoRule()]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('skips when sequence allocation returns nothing', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [autoRule()],
      applyImpl: async () => []
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('skips when sequence allocation throws', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [autoRule()],
      applyImpl: async () => {
        throw new Error('storage unavailable')
      }
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('inherits title, priority, dueDate when configured', async () => {
    const control = makeAutoControl({
      issues: [
        sourceIssue({
          title: 'Mirror me',
          priority: IssuePriority.Urgent,
          dueDate: 20260101
        })
      ],
      rules: [
        autoRule({
          autoCreate: {
            triggerStatuses: [S.inProgress],
            componentMap: {},
            inherit: ['title', 'priority', 'dueDate']
          }
        })
      ]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(1)
    const create = unwrapAutoApplyIf(emitted[0]).create
    expect(create.attributes.title).toBe('Mirror me')
    expect(create.attributes.priority).toBe(IssuePriority.Urgent)
    expect(create.attributes.dueDate).toBe(20260101)
  })

  it('skips milestone inherit when ref is not in target project', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue({ milestone: MILESTONE_A })],
      milestones: [{ _id: MILESTONE_A, _class: tracker.class.Milestone, space: PROJ_A }],
      rules: [
        autoRule({
          autoCreate: { triggerStatuses: [S.inProgress], componentMap: {}, inherit: ['milestone'] }
        })
      ]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(1)
    const create = unwrapAutoApplyIf(emitted[0]).create
    expect(create.attributes.milestone).toBe(null)
    expect(control.ctx.warn).toHaveBeenCalledWith(
      expect.stringContaining('skipped milestone inherit'),
      expect.any(Object)
    )
  })

  it('skips assignee inherit when employee is inactive', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue({ assignee: PERSON_INACTIVE })],
      employees: [{ _id: PERSON_INACTIVE, _class: contact.mixin.Employee, active: false }],
      rules: [
        autoRule({
          autoCreate: { triggerStatuses: [S.inProgress], componentMap: {}, inherit: ['assignee'] }
        })
      ]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(1)
    const create = unwrapAutoApplyIf(emitted[0]).create
    expect(create.attributes.assignee).toBe(null)
    expect(control.ctx.warn).toHaveBeenCalledWith(
      expect.stringContaining('skipped assignee inherit'),
      expect.any(Object)
    )
  })

  it('refuses parentIssue auto-create when source already has a parent', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue({ attachedTo: 'issue:existing-parent' })],
      rules: [autoRule({ linkKind: 'parentIssue' })]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(0)
  })

  it('parentIssue linkKind emits create + source update', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue({ attachedTo: tracker.ids.NoParent })],
      rules: [autoRule({ linkKind: 'parentIssue' })]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(1)
    const { create, update, apply } = unwrapAutoApplyIf(emitted[0])
    expect(create).toBeDefined()
    expect(update).toBeDefined()
    expect(create.attributes.attachedTo).toBe(tracker.ids.NoParent)
    expect(update.objectId).toBe('issue:a-source')
    expect(update.operations.attachedTo).toBe(create.objectId)
    // The source's new `parents[0]` MUST describe the NEW counterpart (its
    // title and identifier), not the source itself. The parent presenter
    // uses `identifier` for the link target; leaking the source identifier
    // here opens the source's own issue or a nonexistent one.
    // Default autoRule has empty inherit, so counterpart title falls back to
    // `${project.identifier} auto-created`; target project identifier is
    // 'BRA' with sequence 10, so counterpart identifier is 'BRA-11'. Source
    // fixture identifier is 'SRC-7' and title 'Source title'.
    expect(update.operations.parents[0]).toMatchObject({
      parentId: create.objectId,
      space: PROJ_B,
      parentTitle: 'BRA auto-created',
      identifier: 'BRA-11'
    })
    expect(update.operations.parents[0].parentTitle).not.toBe('Source title')
    expect(update.operations.parents[0].identifier).not.toBe('SRC-7')
    // notMatch for parentIssue is "source.attachedTo has been reassigned".
    expect(apply.notMatch[0].query).toMatchObject({ _id: 'issue:a-source' })
  })

  it("parentIssue source update's parents entry uses counterpart title and identifier, not source's", async () => {
    // Distinct-identifiers case: source lives in a project whose identifier
    // string shares no prefix with the target's, and inherit:['title'] means
    // the counterpart title equals the source title. A regression that
    // copied source values into the `parents` entry would still populate
    // `parentTitle` with the source title (they match by coincidence) but
    // would set `identifier` to source's 'DIFF-999', not the counterpart's
    // 'BRA-11'. The assertion catches that path.
    const control = makeAutoControl({
      issues: [
        sourceIssue({
          attachedTo: tracker.ids.NoParent,
          identifier: 'DIFF-999',
          title: 'Carry-over title'
        })
      ],
      rules: [
        autoRule({
          linkKind: 'parentIssue',
          autoCreate: {
            triggerStatuses: [S.inProgress],
            componentMap: {},
            inherit: ['title']
          }
        })
      ]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(1)
    const { create, update } = unwrapAutoApplyIf(emitted[0])
    expect(create.attributes.title).toBe('Carry-over title')
    expect(create.attributes.identifier).toBe('BRA-11')
    expect(update.operations.parents[0]).toMatchObject({
      parentId: create.objectId,
      space: PROJ_B,
      parentTitle: 'Carry-over title',
      identifier: 'BRA-11'
    })
    // Key regression guard: counterpart identifier, never source identifier.
    expect(update.operations.parents[0].identifier).not.toBe('DIFF-999')
  })

  it('suppresses duplicate auto-create for same (source, rule) in one request', async () => {
    const control = makeAutoControl({
      issues: [sourceIssue()],
      rules: [autoRule()]
    })
    const emitted = await rawEmit(
      [
        updateTx(S.inProgress, { objectId: 'issue:a-source', modifiedOn: 1001 }),
        updateTx(S.inProgress, { objectId: 'issue:a-source', modifiedOn: 1002 })
      ],
      control
    )
    expect(emitted).toHaveLength(1)
  })
})

/**
 * Rev-9: the two findings from Artyom's review of the auto-create PR.
 *
 *  1. The emitted create (and, for `parentIssue`, the source update) must be
 *     built with `createTxCollectionCUD`, because `TriggersMiddleware` reads
 *     `attachedTo` / `attachedToClass` / `collection` off the TRANSACTION to
 *     decide whether a parent's collection counter moved. The same fields in
 *     the document attributes are invisible to it. The review asked for the
 *     counter to be tested "through the real middleware", so these tests run
 *     a real `TriggersMiddleware` over the emitted txes and assert on the
 *     derived txes it produces, with a control case that degrades the tx back
 *     to the pre-fix shape and shows the counter never moves.
 *
 *  2. The rank must be computed in the trigger. `RankMiddleware` sits at
 *     `pipeline.ts:148` and `TriggersMiddleware` at `pipeline.ts:169`, so a
 *     `RANK_AUTO` ('') emitted by a trigger is never filled in and the
 *     counterpart is stuck at the top of every rank-sorted view forever.
 */

/**
 * Build a real `TriggersMiddleware` over an in-memory `docs` array.
 *
 * `next` owns the array: it serves `findAll` for the parent lookups and
 * applies `TxCreateDoc` by appending the new row, so a create and the update
 * that references it can travel in the same batch the way they do in the real
 * pipeline (`TriggersMiddleware.tx` calls `provideTx` before `processDerived`,
 * so the row exists by the time the counter logic looks for it).
 *
 * `context.derived.tx` is the sink the middleware pushes its derived txes
 * into; the returned `derived` array is what the assertions read.
 */
// Every middleware built here owns a 30-minute cache-clear interval; jest
// never exits while one is live, so the describe block closes them.
const openTriggerMws: Any[] = []

async function makeRealTriggersMw (docs: Any[]): Promise<{ mw: Any, ctx: Any, derived: Any[] }> {
  const ctx: Any = new MeasureMetricsContext('workflow-rules-test', {})
  ctx.contextData = {
    removedMap: new Map(),
    contextCache: new Map(),
    socialStringsToUsers: new Map(),
    asyncRequests: [],
    isAsyncContext: false
  }
  const derived: Any[] = []

  const next: Any = {
    findAll: async (_c: Any, _class: string, query: Any) => {
      const res = docs.filter((d) => {
        if (d._class !== _class) return false
        for (const [k, v] of Object.entries(query)) {
          if (d[k] !== v) return false
        }
        return true
      })
      return Object.assign([...res], { total: res.length })
    },
    tx: async (_c: Any, txes: Any[]) => {
      for (const t of txes) {
        if (t._class === core.class.TxCreateDoc) {
          docs.push({ _id: t.objectId, _class: t.objectClass, space: t.objectSpace, ...t.attributes })
        }
      }
      return {}
    },
    groupBy: async () => new Map(),
    searchFulltext: async () => ({ docs: [] }),
    handleBroadcast: async () => {},
    loadModel: async () => [],
    domainRequest: async (_c: Any, d: Any) => ({ domain: d, value: null }),
    closeSession: async () => {},
    close: async () => {}
  }

  // Minimal hierarchy: every class is its own base class, nothing is a mixin,
  // and `subIssues` is the only collection attribute. `isDerived` by equality
  // keeps `processRemove` / `processMove` out of the way for our tx shapes.
  const hierarchy: Any = {
    isDerived: (a: string, b: string) => a === b,
    getDomain: () => 'tracker',
    findDomain: () => 'tracker',
    getBaseClass: (c: string) => c,
    getClass: (c: string) => ({ _id: c }),
    findClass: (c: string) => ({ _id: c }),
    hasMixin: () => false,
    getClassifierProp: () => undefined,
    setClassifierProp: () => {},
    findAttribute: (_c: string, name: string) => (name === 'subIssues' ? {} : undefined),
    getAllAttributes: () => new Map(),
    getDescendants: () => [],
    updateLookupMixin: (_c: string, v: Any) => v
  }

  const context: Any = {
    workspace: {},
    hierarchy,
    modelDb: { findAllSync: () => [] },
    branding: null,
    contextVars: {},
    storageAdapter: {},
    lowLevelStorage: {},
    derived: {
      tx: async (_c: Any, txes: Any[]) => {
        derived.push(...txes)
        return {}
      }
    },
    head: { handleBroadcast: async () => {} }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mw = await TriggersMiddleware.create(ctx as any, context as any, next as any)
  openTriggerMws.push(mw)
  return { mw, ctx, derived }
}

/** Pick the `$inc` counter txes out of what the middleware derived. */
function counterTxes (derived: Any[]): Any[] {
  return derived.filter((t) => t._class === core.class.TxUpdateDoc && t.operations?.$inc !== undefined)
}

/**
 * `makeAutoControl` plus generic store semantics for `sort` and `limit`.
 * `allocateRank` asks for the last issue by rank; the plain fixture store
 * ignores both options and would hand back an arbitrary row. This adds only
 * what any real store does, no knowledge of what the query means.
 */
function makeRankControl (opts: AutoWorldOptions = {}): any {
  const control = makeAutoControl(opts)
  const inner = control.findAll.getMockImplementation()
  control.findAll.mockImplementation(async (c: unknown, _class: Ref<any>, q: any, o?: any) => {
    let res: any[] = [...(await inner(c, _class, q, o))]
    if (o?.sort != null) {
      const fields = Object.entries<number>(o.sort)
      res.sort((a, b) => {
        for (const [field, dir] of fields) {
          const av = a[field] ?? ''
          const bv = b[field] ?? ''
          if (av === bv) continue
          return (av > bv ? 1 : -1) * (dir === SortingOrder.Descending ? -1 : 1)
        }
        return 0
      })
    }
    if (typeof o?.limit === 'number') res = res.slice(0, o.limit)
    return res
  })
  return control
}

describe('rev-9: collection counter through the real TriggersMiddleware', () => {
  afterEach(async () => {
    for (const mw of openTriggerMws.splice(0)) {
      await mw.close()
    }
  })

  it('subIssue create moves the source parent counter', async () => {
    const source = sourceIssue()
    const control = makeAutoControl({ issues: [source], rules: [autoRule()] })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const { create } = unwrapAutoApplyIf(emitted[0])

    // The collection fields must sit on the TRANSACTION, not only in
    // `create.attributes`. This is the shape `processCollection` reads.
    expect(create.attachedTo).toBe('issue:a-source')
    expect(create.attachedToClass).toBe(tracker.class.Issue)
    expect(create.collection).toBe('subIssues')

    const docs: Any[] = [{ ...source }]
    const { mw, ctx, derived } = await makeRealTriggersMw(docs)
    await mw.tx(ctx, [create])

    const counters = counterTxes(derived)
    expect(counters).toHaveLength(1)
    expect(counters[0].objectId).toBe('issue:a-source')
    expect(counters[0].operations.$inc).toEqual({ subIssues: 1 })
  })

  it('control: collection fields only in attributes leave the counter untouched (pre-fix shape)', async () => {
    // Rev-8 shipped a bare `createTxCreateDoc`: `attachedTo` lived in the
    // document attributes, where `processCollection` never looks. Degrade the
    // emitted tx back to that shape and the parent counter never moves, which
    // is exactly the bug Artyom flagged.
    const source = sourceIssue()
    const control = makeAutoControl({ issues: [source], rules: [autoRule()] })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const { create } = unwrapAutoApplyIf(emitted[0])
    const degraded: Any = { ...create }
    delete degraded.attachedTo
    delete degraded.attachedToClass
    delete degraded.collection

    const docs: Any[] = [{ ...source }]
    const { mw, ctx, derived } = await makeRealTriggersMw(docs)
    await mw.tx(ctx, [degraded])

    expect(counterTxes(derived)).toHaveLength(0)
  })

  it('parentIssue source update moves the counter onto the new counterpart', async () => {
    const source = sourceIssue({ attachedTo: tracker.ids.NoParent })
    const control = makeAutoControl({ issues: [source], rules: [autoRule({ linkKind: 'parentIssue' })] })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const { create, update } = unwrapAutoApplyIf(emitted[0])

    // The wrapper names the source's CURRENT parent, the way
    // `TxOperations.update` does for an AttachedDoc; `updateCollection` bails
    // out when the tx's `attachedTo` equals `operations.attachedTo`.
    expect(update.attachedTo).toBe(tracker.ids.NoParent)
    expect(update.collection).toBe('subIssues')
    expect(update.operations.attachedTo).toBe(create.objectId)

    const docs: Any[] = [{ ...source }]
    const { mw, ctx, derived } = await makeRealTriggersMw(docs)
    // Both txes in one batch: the create lands in the store before the
    // counter logic looks for the new parent, as in the real pipeline.
    await mw.tx(ctx, [create, update])

    const counters = counterTxes(derived)
    // Old side is NoParent and resolves to nothing, so only the +1 survives.
    expect(counters).toHaveLength(1)
    expect(counters[0].objectId).toBe(create.objectId)
    expect(counters[0].operations.$inc).toEqual({ subIssues: 1 })
  })

  it('control: naming the new parent on both sides of the update emits no counter tx', async () => {
    // Guard for the first attempt at this fix: wrapping the source update
    // with `attachedTo: newId` makes `operations.attachedTo === colTx.attachedTo`,
    // and `updateCollection` returns early. The counter silently never moves.
    const source = sourceIssue({ attachedTo: tracker.ids.NoParent })
    const control = makeAutoControl({ issues: [source], rules: [autoRule({ linkKind: 'parentIssue' })] })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const { create, update } = unwrapAutoApplyIf(emitted[0])
    const degraded: Any = { ...update, attachedTo: create.objectId }

    const docs: Any[] = [{ ...source }]
    const { mw, ctx, derived } = await makeRealTriggersMw(docs)
    await mw.tx(ctx, [create, degraded])

    expect(counterTxes(derived)).toHaveLength(0)
  })
})

describe('rev-9: rank is computed in the trigger', () => {
  it('never emits RANK_AUTO', async () => {
    const control = makeRankControl({ issues: [sourceIssue()], rules: [autoRule()] })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const { create } = unwrapAutoApplyIf(emitted[0])
    // RankMiddleware (pipeline.ts:148) runs BEFORE TriggersMiddleware
    // (pipeline.ts:169), so an empty rank emitted here is never filled in.
    expect(typeof create.attributes.rank).toBe('string')
    expect(create.attributes.rank).not.toBe('')
  })

  it('first issue in an empty target project gets the middle rank', async () => {
    const control = makeRankControl({ issues: [sourceIssue()], rules: [autoRule()] })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const { create } = unwrapAutoApplyIf(emitted[0])
    expect(create.attributes.rank).toBe(makeRank(undefined, undefined))
  })

  it('sorts after the last existing issue in the target project', async () => {
    const r1 = makeRank(undefined, undefined)
    const r2 = makeRank(r1, undefined)
    const control = makeRankControl({
      issues: [
        sourceIssue(),
        issue({ _id: 'issue:b-old1', space: PROJ_B, rank: r1 }),
        issue({ _id: 'issue:b-old2', space: PROJ_B, rank: r2 })
      ],
      rules: [autoRule()]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const { create } = unwrapAutoApplyIf(emitted[0])
    // Ranks are compared as plain strings by the store, so this is the same
    // ordering a rank-sorted query would see.
    expect(create.attributes.rank > r2).toBe(true)
    expect(create.attributes.rank).toBe(makeRank(r2, undefined))
  })

  it('ignores ranks from other projects', async () => {
    // A high rank in the SOURCE project must not be mistaken for the target
    // project's last rank. The query is scoped to `rule.linkedProject`.
    const r1 = makeRank(undefined, undefined)
    const far = makeRank(makeRank(makeRank(r1, undefined), undefined), undefined)
    const control = makeRankControl({
      issues: [sourceIssue({ rank: far }), issue({ _id: 'issue:a-other', space: PROJ_A, rank: far })],
      rules: [autoRule()]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const { create } = unwrapAutoApplyIf(emitted[0])
    expect(create.attributes.rank).toBe(makeRank(undefined, undefined))
    expect(create.attributes.rank < far).toBe(true)
  })

  it('asks the store for the last rank in the target project only', async () => {
    const control = makeRankControl({ issues: [sourceIssue()], rules: [autoRule()] })
    await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const rankCall = control.findAll.mock.calls.find(
      (c: any[]) => c[1] === tracker.class.Issue && c[3]?.sort?.rank !== undefined
    )
    expect(rankCall).toBeDefined()
    expect(rankCall[2]).toEqual({ space: PROJ_B })
    expect(rankCall[3].sort).toEqual({ rank: SortingOrder.Descending })
    expect(rankCall[3].limit).toBe(1)
  })

  it('falls back to a first-in-space rank when the last rank is unparsable', async () => {
    // One corrupt row must not take the whole transaction down with it.
    const control = makeRankControl({
      issues: [sourceIssue(), issue({ _id: 'issue:b-corrupt', space: PROJ_B, rank: 'not-a-lexorank' })],
      rules: [autoRule()]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    expect(emitted).toHaveLength(1)
    const { create } = unwrapAutoApplyIf(emitted[0])
    expect(create.attributes.rank).toBe(makeRank(undefined, undefined))
    expect(control.ctx.warn).toHaveBeenCalledWith(expect.stringContaining('unparsable last rank'), expect.any(Object))
  })

  it('treats an empty stored rank as no rank at all', async () => {
    // A row still carrying RANK_AUTO must not be parsed as a predecessor.
    const control = makeRankControl({
      issues: [sourceIssue(), issue({ _id: 'issue:b-auto', space: PROJ_B, rank: '' })],
      rules: [autoRule()]
    })
    const emitted = await rawEmit([updateTx(S.inProgress, { objectId: 'issue:a-source' })], control)
    const { create } = unwrapAutoApplyIf(emitted[0])
    expect(create.attributes.rank).toBe(makeRank(undefined, undefined))
  })
})
