// SPDX-License-Identifier: EPL-2.0
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aggregateActivity, collectActivity, createClient, renderActivity } from './repository-activity.mjs'

const NOW = new Date('2026-12-04T04:00:00.000Z')
const HUMAN = { login: 'alice', type: 'User' }
const BOT = { login: 'automation[bot]', type: 'Bot' }
const commit = (sha, date, author = HUMAN) => ({
  sha, author, commit: { committer: { date }, author: { name: 'Alice' } }
})
const issue = (number, created, extra = {}) => ({
  number, user: HUMAN, created_at: created, closed_at: null, state: 'open', ...extra
})
const summarize = (commits = [], issues = []) => aggregateActivity({
  repository: 'owner/repo', branch: 'develop', commits, issues, now: NOW
})

test('counts UTC boundaries, excludes future/old commits, deduplicates SHAs and ignores bots', () => {
  const first = commit('first', '2026-11-05T00:00:00Z')
  const result = summarize([
    first, first, commit('last', '2026-12-04T04:00:00Z'),
    commit('old', '2026-11-04T23:59:59Z'), commit('future', '2026-12-04T04:00:01Z'),
    commit('bot', '2026-12-01T00:00:00Z', BOT)
  ])
  assert.equal(result.since, '2026-11-05T00:00:00.000Z')
  assert.equal(result.totals.commits, 2)
  assert.equal(result.daily.length, 30)
  assert.equal(result.daily[0].commits, 1)
  assert.equal(result.daily[29].commits, 1)
})

test('separates issues and PRs, counts old items closed recently, excludes reopened and bot-authored items', () => {
  const result = summarize([], [
    issue(1, '2026-12-01T00:00:00Z'),
    issue(2, '2026-12-02T00:00:00Z', { pull_request: {}, state: 'closed', closed_at: '2026-12-03T00:00:00Z' }),
    issue(3, '2025-01-01T00:00:00Z', { state: 'closed', closed_at: '2026-12-01T00:00:00Z' }),
    issue(4, '2025-01-01T00:00:00Z', { closed_at: '2026-12-01T00:00:00Z' }),
    issue(5, '2026-12-01T00:00:00Z', { user: BOT }),
    issue(1, '2026-12-01T00:00:00Z')
  ])
  assert.deepEqual(result.totals, {
    commits: 0, pullRequestsOpened: 1, pullRequestsClosed: 1, issuesOpened: 1, issuesClosed: 1
  })
  assert.deepEqual(result.contributors, [{ name: 'alice', commits: 0, pullRequests: 1, issues: 1 }])
})

test('handles unlinked authors without exposing email and excludes unlinked bot authors', () => {
  const human = commit('human', '2026-12-01T00:00:00Z', null)
  human.commit.author.email = 'private@example.com'
  const bot = commit('bot', '2026-12-01T00:00:00Z', null)
  bot.commit.author.name = 'dependabot[bot]'
  const result = summarize([human, bot])
  assert.equal(result.totals.commits, 1)
  assert.equal(result.contributors[0].name, 'Alice')
  assert.ok(!JSON.stringify(result).includes('private@example.com'))
})

test('handles calendar windows crossing year and leap-day boundaries', () => {
  for (const [now, expected] of [['2026-01-04T00:00:00Z', '2025-12-06'], ['2024-03-01T00:00:00Z', '2024-02-01']]) {
    const result = aggregateActivity({ commits: [], issues: [], now: new Date(now) })
    assert.equal(result.daily[0].date, expected)
    assert.equal(result.daily[29].date, now.slice(0, 10))
  }
})

test('renders empty periods and escapes repository and author text', () => {
  const empty = renderActivity(summarize())
  assert.match(empty, /No activity in this period/)
  assert.doesNotMatch(empty, /Peak:/)
  assert.ok(!/NaN|Infinity/.test(empty))
  const data = summarize([commit('a', '2026-12-01T00:00:00Z')])
  data.repository = '<script>&"test"'
  data.contributors[0].name = '<svg onload="bad">'
  const svg = renderActivity(data)
  assert.ok(!svg.includes('<script>'))
  assert.ok(!svg.includes('<svg onload='))
  assert.match(svg, /&lt;script&gt;&amp;&quot;test&quot;/)
  assert.match(svg, /Updated 2026-12-04 04:00 UTC/)
})

test('clips each daily stack, labels the peak and shows only nonzero contributor counts', () => {
  const date = '2026-12-01T00:00:00Z'
  const svg = renderActivity(summarize([commit('a', date)], [
    issue(1, date, { pull_request: {} }),
    issue(2, date, { pull_request: {} }),
    issue(3, '2026-12-02T00:00:00Z', { user: { login: 'bob', type: 'User' } })
  ]))
  assert.match(svg, />Peak: 3<\/text>/)
  const clipIds = [...svg.matchAll(/<clipPath id="([^"]+)"/g)].map((match) => match[1])
  const stackClipIds = [...svg.matchAll(/<g clip-path="url\(#([^)]+)\)"/g)].map((match) => match[1])
  assert.equal(clipIds.length, 2)
  assert.equal(new Set(clipIds).size, 2)
  assert.deepEqual(stackClipIds, clipIds)
  assert.match(svg, />1 commit · 2 PRs opened<\/text>/)
  assert.match(svg, />1 issue opened<\/text>/)
  assert.doesNotMatch(svg, />0 (commits|PRs|issues)|· 0 (commits|PRs|issues)/)
})

test('follows all result pages and authenticates requests', async () => {
  const calls = []
  const client = createClient('test-token', { fetchImpl: async (url, options) => {
    calls.push(url.href)
    assert.equal(options.headers.Authorization, 'Bearer test-token')
    return calls.length === 1
      ? new Response('[1,2]', { headers: { link: '<https://api.github.com/items?page=2>; rel="next", <https://api.github.com/items?page=2>; rel="last"' } })
      : new Response('[3]')
  } })
  assert.deepEqual(await client.list('/items'), [1, 2, 3])
  assert.equal(calls.length, 2)
})

test('does not follow a pagination link to another host', async () => {
  let requests = 0
  const client = createClient('test-token', { fetchImpl: async () => {
    requests++
    return new Response('[]', { headers: { link: '<https://example.com/steal>; rel="next"' } })
  } })
  await assert.rejects(client.list('/items'), /outside api.github.com/)
  assert.equal(requests, 1)
})

test('retries transient errors and fails on permissions or long rate limits', async () => {
  let calls = 0
  const waits = []
  const client = createClient('', { fetchImpl: async () => {
    calls++
    if (calls === 1) throw new Error('network unavailable')
    if (calls === 2) return new Response('', { status: 503 })
    if (calls === 3) return new Response('', { status: 429, headers: { 'retry-after': '1' } })
    return new Response('{"ok":true}')
  }, wait: async (ms) => { waits.push(ms) } })
  assert.deepEqual(await client.get('/items'), { ok: true })
  assert.deepEqual(waits, [1000, 2000, 1000])
  for (const [status, headers] of [[403, {}], [429, { 'retry-after': '3600' }]]) {
    const failing = createClient('', { fetchImpl: async () => new Response('', { status, headers }),
      wait: async () => assert.fail('Must not retry permission failures or wait an hour') })
    await assert.rejects(failing.get('/items'), new RegExp(`GitHub API ${status}`))
  }
})

test('waits a minute for secondary rate limits without Retry-After', async () => {
  for (const [status, response] of [
    [429, () => new Response(null, { status: 429 })],
    [403, () => Response.json({ message: 'You have exceeded a secondary rate limit.' }, {
      status: 403,
      headers: { 'x-ratelimit-remaining': '42', 'x-ratelimit-reset': '1' }
    })]
  ]) {
    const waits = []
    let calls = 0
    const client = createClient('', { fetchImpl: async () => {
      calls++
      return response()
    }, wait: async (ms) => { waits.push(ms) } })
    await assert.rejects(client.get('/items'), new RegExp(`GitHub API ${status}.*rate limit reached`))
    assert.deepEqual(waits, [60000])
    assert.equal(calls, 2)
  }
})

test('waits for the primary rate limit reset', async (t) => {
  t.mock.method(Date, 'now', () => NOW.getTime())
  const waits = []
  const client = createClient('', { fetchImpl: async () => waits.length === 0
    ? new Response(null, { status: 403, headers: {
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': String(NOW.getTime() / 1000 + 10)
    } })
    : Response.json({ ok: true }),
  wait: async (ms) => { waits.push(ms) } })
  assert.deepEqual(await client.get('/items'), { ok: true })
  assert.deepEqual(waits, [11000])
})

test('never returns incomplete statistics after a later page fails', async () => {
  let requests = 0
  const client = createClient('', { fetchImpl: async () => {
    requests++
    return requests === 1
      ? new Response('[1]', { headers: { link: '<https://api.github.com/items?page=2>; rel="next"' } })
      : new Response('', { status: 500 })
  }, wait: async () => {} })
  await assert.rejects(client.list('/items'), /GitHub API 500/)
})

test('counts every issue and PR when an item is updated between page requests', async () => {
  const items = Array.from({ length: 200 }, (_, index) => {
    const created = new Date(Date.parse('2026-12-01T00:00:00Z') + index * 1000).toISOString()
    return issue(index + 1, created, {
      updated_at: created,
      ...(index % 2 === 1 ? { pull_request: {} } : {})
    })
  })
  let pages = 0
  const client = createClient('', { fetchImpl: async (url) => {
    if (url.pathname.endsWith('/commits')) return new Response('[]')
    if (url.pathname.endsWith('/branches/develop')) return Response.json({ commit: { sha: 'original-head' } })
    if (!url.pathname.endsWith('/issues')) return new Response('{"default_branch":"develop"}')
    const page = Number(url.searchParams.get('page') ?? 1)
    const size = Number(url.searchParams.get('per_page'))
    const field = url.searchParams.get('sort') === 'created' ? 'created_at' : 'updated_at'
    const sorted = items.filter((item) => Date.parse(item.updated_at) > Date.parse(url.searchParams.get('since')))
      .sort((a, b) => Date.parse(a[field]) - Date.parse(b[field]))
    const body = JSON.stringify(sorted.slice((page - 1) * size, page * size))
    const headers = {}
    if (page * size < sorted.length) {
      const next = new URL(url)
      next.searchParams.set('page', String(page + 1))
      headers.link = `<${next.href}>; rel="next"`
    }
    if (page === 1) items[0].updated_at = NOW.toISOString()
    pages++
    return new Response(body, { headers })
  } })
  const result = await collectActivity(client, 'owner/repo', 'develop', NOW)
  assert.equal(pages, 2)
  assert.equal(result.totals.issuesOpened, 100)
  assert.equal(result.totals.pullRequestsOpened, 100)
  assert.equal(result.contributors[0].issues, 100)
})

test('paginates the original commit history when the branch moves', async () => {
  const date = '2026-12-01T00:00:00Z'
  const original = Array.from({ length: 200 }, (_, index) => commit(`original-${index}`, date))
  const updated = [commit('newly-reachable-first', date), ...original, commit('newly-reachable-last', date)]
  let head = 'original-head'
  let branchLookups = 0
  const requestedRefs = []
  const client = createClient('', { fetchImpl: async (url) => {
    switch (url.pathname) {
      case '/repos/owner/repo': return Response.json({ default_branch: 'develop' })
      case '/repos/owner/repo/branches/develop':
        branchLookups++
        return Response.json({ commit: { sha: head } })
      case '/repos/owner/repo/issues': return Response.json([])
      case '/repos/owner/repo/commits': {
        const ref = url.searchParams.get('sha')
        requestedRefs.push(ref)
        const resolvedRef = ref === 'develop' ? head : ref
        const history = resolvedRef === 'original-head' ? original : updated
        const page = Number(url.searchParams.get('page') ?? 1)
        const size = Number(url.searchParams.get('per_page'))
        const headers = {}
        if (page * size < history.length) {
          const next = new URL(url)
          next.searchParams.set('page', String(page + 1))
          headers.link = `<${next.href}>; rel="next"`
        }
        head = 'updated-head'
        return Response.json(history.slice((page - 1) * size, page * size), { headers })
      }
      default: assert.fail(`Unexpected request for ${url.pathname}`)
    }
  } })
  const result = await collectActivity(client, 'owner/repo', undefined, NOW)
  assert.equal(result.totals.commits, 200)
  assert.deepEqual(requestedRefs, ['original-head', 'original-head'])
  assert.equal(branchLookups, 1)
  assert.equal(result.branch, 'develop')
})

test('collection selects branch explicitly and fetches updated items without search truncation', async () => {
  const paths = []
  const client = {
    async get (path) {
      switch (path) {
        case '/repos/owner/repo': return { default_branch: 'main' }
        case '/repos/owner/repo/branches/feature%2Fnext': return { commit: { sha: 'feature-head' } }
        case '/repos/owner/repo/branches/main': return { commit: { sha: 'main-head' } }
        default: assert.fail(`Unexpected request for ${path}`)
      }
    },
    async list (path) { paths.push(new URL(path, 'https://api.github.com')); return [] }
  }
  const result = await collectActivity(client, 'owner/repo', 'feature/next', NOW)
  assert.equal(result.branch, 'feature/next')
  assert.equal(paths[0].searchParams.get('sha'), 'feature-head')
  assert.equal(paths[1].searchParams.get('state'), 'all')
  assert.equal(paths[1].searchParams.get('since'), result.since)
  assert.equal(paths[1].searchParams.get('sort'), 'created')
  assert.equal(paths[1].searchParams.get('direction'), 'asc')
  assert.equal((await collectActivity(client, 'owner/repo', undefined, NOW)).branch, 'main')
  assert.equal(paths[2].searchParams.get('sha'), 'main-head')
  await assert.rejects(collectActivity(client, '../bad', undefined, NOW), /owner\/repository/)
})
