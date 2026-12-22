// SPDX-License-Identifier: EPL-2.0
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const API_URL = 'https://api.github.com'
const DAY_MS = 86400000
const MAX_RETRY_DELAY_MS = 60000

/** GitHub REST client with bounded retries and complete Link-header pagination. */
export function createClient (token, { fetchImpl = fetch, wait = sleep } = {}) {
  async function request (path) {
    const url = new URL(path, API_URL)
    if (url.origin !== API_URL) throw new Error('Refusing to send credentials outside api.github.com')
    for (let attempt = 0; attempt < 4; attempt++) {
      let response
      try {
        response = await fetchImpl(url, {
          headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'repository-activity',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          redirect: 'error',
          signal: AbortSignal.timeout(30000)
        })
      } catch (error) {
        if (attempt === 3) throw new Error('GitHub API request failed after four attempts', { cause: error })
        await wait(1000 * 2 ** attempt)
        continue
      }
      if (response.ok) return { data: await response.json(), headers: response.headers }
      const retryAfter = response.headers.get('retry-after')
      const reset = response.headers.get('x-ratelimit-reset')
      const rateLimitStatus = response.status === 403 || response.status === 429
      const primaryLimit = rateLimitStatus && response.headers.get('x-ratelimit-remaining') === '0'
      const errorBody = response.status === 403 && !primaryLimit && retryAfter === null
        ? await response.json().catch(() => undefined)
        : undefined
      const secondaryLimit = !primaryLimit && (response.status === 429 ||
        (response.status === 403 && (retryAfter !== null ||
          (typeof errorBody?.message === 'string' && /secondary rate limit/i.test(errorBody.message)))))
      const rateLimited = primaryLimit || secondaryLimit
      const delay = retryAfter !== null
        ? Number(retryAfter) * 1000
        : primaryLimit && reset !== null
          ? Math.max(1000, Number(reset) * 1000 - Date.now() + 1000)
          : (rateLimited ? MAX_RETRY_DELAY_MS : 1000) * 2 ** attempt
      if (attempt < 3 && (rateLimited || response.status >= 500) && delay >= 0 && delay <= MAX_RETRY_DELAY_MS) {
        await wait(delay)
        continue
      }
      throw new Error(`GitHub API ${response.status} for ${url.pathname}${rateLimited ? '; rate limit reached, retry the workflow later' : ''}`)
    }
    throw new Error('GitHub API retry limit reached')
  }

  return {
    async get (path) { return (await request(path)).data },
    async list (path) {
      const items = []
      let next = path
      for (let page = 0; next !== undefined; page++) {
        if (page >= 500) throw new Error('Pagination exceeded 500 pages; refusing to publish incomplete statistics')
        const { data, headers } = await request(next)
        if (!Array.isArray(data)) throw new Error('Expected a paginated GitHub API array')
        items.push(...data)
        next = headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1]
      }
      return items
    }
  }
}

function isBot (user) {
  return user?.type === 'Bot' || /\[bot\]$/i.test(user?.login ?? '')
}

/** Count calendar days in UTC; contributors are commit authors and newly opened item authors. */
export function aggregateActivity ({ repository, branch, commits, issues, now = new Date() }) {
  const until = now.toISOString()
  const start = new Date(until.slice(0, 10))
  start.setUTCDate(start.getUTCDate() - 29)
  const since = start.toISOString()
  const inWindow = (date) => typeof date === 'string' && Date.parse(date) >= start.getTime() && Date.parse(date) <= now.getTime()
  const daily = Array.from({ length: 30 }, (_, index) => ({
    date: new Date(start.getTime() + index * DAY_MS).toISOString().slice(0, 10),
    commits: 0, pullRequests: 0, issues: 0
  }))
  const contributors = new Map()
  const totals = { commits: 0, pullRequestsOpened: 0, pullRequestsClosed: 0, issuesOpened: 0, issuesClosed: 0 }
  const add = (date, category, user, fallback) => {
    daily[Math.floor((Date.parse(date) - start.getTime()) / DAY_MS)][category]++
    const name = user?.login ?? fallback ?? 'Unknown author'
    const key = user?.login ? `github:${name.toLowerCase()}` : `git:${name}`
    const person = contributors.get(key) ?? { name, commits: 0, pullRequests: 0, issues: 0 }
    person[category]++
    contributors.set(key, person)
  }
  for (const commit of new Map(commits.map((item) => [item.sha, item])).values()) {
    const date = commit.commit.committer?.date
    const authorName = commit.commit.author?.name
    if (!inWindow(date) || isBot(commit.author) || (!commit.author && /\[bot\]$/i.test(authorName ?? ''))) continue
    totals.commits++
    add(date, 'commits', commit.author, authorName)
  }
  for (const issue of new Map(issues.map((item) => [item.number, item])).values()) {
    if (isBot(issue.user)) continue
    const prefix = issue.pull_request ? 'pullRequests' : 'issues'
    if (inWindow(issue.created_at)) {
      totals[`${prefix}Opened`]++
      add(issue.created_at, prefix, issue.user)
    }
    if (issue.state === 'closed' && inWindow(issue.closed_at)) totals[`${prefix}Closed`]++
  }
  return {
    repository, branch, since, until, generatedAt: until, totals, daily,
    contributors: [...contributors.values()].sort((a, b) => {
      const score = (person) => person.commits + person.pullRequests + person.issues
      return score(b) - score(a) || a.name.localeCompare(b.name, 'en')
    })
  }
}

/** Read repository-wide issues/PRs and commits reachable from the selected branch. */
export async function collectActivity (client, repository, branch, now = new Date()) {
  if (!/^[\w-]+\/[\w.-]+$/.test(repository) || ['.', '..'].includes(repository.split('/')[1])) {
    throw new Error('GITHUB_REPOSITORY must be owner/repository')
  }
  const base = `/repos/${repository}`
  const metadata = await client.get(base)
  branch = branch || metadata.default_branch
  const { commit: { sha } } = await client.get(`${base}/branches/${encodeURIComponent(branch)}`)
  const { since, until } = aggregateActivity({ repository, branch, commits: [], issues: [], now })
  const query = (params) => new URLSearchParams({ per_page: '100', ...params })
  const [commits, issues] = await Promise.all([
    client.list(`${base}/commits?${query({ sha, since, until })}`),
    client.list(`${base}/issues?${query({ state: 'all', since, sort: 'created', direction: 'asc' })}`)
  ])
  return aggregateActivity({ repository, branch, commits, issues, now })
}

function escapeXml (value) {
  return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character])
}

/** Render a standalone SVG without remote fonts, images, or executable content. */
export function renderActivity (activity) {
  const { totals, contributors, daily } = activity
  const colors = { commits: '#f97316', pullRequests: '#a855f7', issues: '#3b82f6' }
  const text = (x, y, value, className = '', extra = '') =>
    `<text x="${x}" y="${y}" class="${className}" ${extra}>${escapeXml(value)}</text>`
  const cards = [
    ['Commits', totals.commits],
    ['PRs opened', totals.pullRequestsOpened, `${totals.pullRequestsClosed} closed, including merged`],
    ['Issues opened', totals.issuesOpened, `${totals.issuesClosed} closed`],
    ['Contributors', contributors.length, 'commit and opened-item authors']
  ].map(([label, count, detail], index) => {
    const x = 24 + index * 240
    return `<rect x="${x}" y="58" width="228" height="112" rx="10" class="panel"/>` +
      text(x + 16, 84, label, 'muted label') + text(x + 16, 123, count, 'number') +
      (detail === undefined ? '' : text(x + 16, 151, detail, 'muted small'))
  }).join('')
  const dailyTotals = daily.map((day) => day.commits + day.pullRequests + day.issues)
  const max = Math.max(...dailyTotals)
  const chartBottom = 362
  const chartHeight = 132
  const barWidth = 21
  const barLeft = (index) => 48 + index * 31
  const bars = daily.map((day, index) => {
    const x = barLeft(index)
    let count = 0
    let y = chartBottom
    const segments = Object.entries(colors).map(([category, color]) => {
      if (day[category] === 0) return ''
      const bottom = y
      count += day[category]
      y = Number((chartBottom - count / max * chartHeight).toFixed(2))
      return `<rect x="${x}" y="${y}" width="${barWidth}" height="${(bottom - y).toFixed(2)}" fill="${color}"><title>${escapeXml(`${day.date}: ${day[category]} ${category}`)}</title></rect>`
    }).join('')
    if (count === 0) return ''
    const clipId = `activity-bar-${index}`
    return `<defs><clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${barWidth}" height="${(chartBottom - y).toFixed(2)}" rx="2"/></clipPath></defs>` +
      `<g clip-path="url(#${clipId})">${segments}</g>`
  }).join('')
  const peak = max > 0
    ? text(barLeft(dailyTotals.indexOf(max)) + barWidth / 2, chartBottom - chartHeight - 8, `Peak: ${max}`,
      'muted small', 'text-anchor="middle"')
    : ''
  const people = contributors.slice(0, 6).map((person, index) => {
    const x = 40 + (index % 2) * 478
    const y = 457 + Math.floor(index / 2) * 49
    const name = person.name.length > 28 ? `${person.name.slice(0, 27)}…` : person.name
    const counts = [
      [person.commits, 'commit', 'commits'],
      [person.pullRequests, 'PR opened', 'PRs opened'],
      [person.issues, 'issue opened', 'issues opened']
    ].filter(([count]) => count > 0)
      .map(([count, singular, plural]) => `${count} ${count === 1 ? singular : plural}`)
      .join(' · ')
    return text(x, y, name, 'label') + text(x, y + 19, counts, 'muted small')
  }).join('')
  const legend = Object.entries(colors).map(([category, color], index) =>
    `<circle cx="${590 + index * 133}" cy="201" r="4" fill="${color}"/>` +
    text(600 + index * 133, 205, { commits: 'Commits', pullRequests: 'PRs opened', issues: 'Issues opened' }[category], 'muted small')
  ).join('')
  const updated = activity.generatedAt.replace('T', ' ').slice(0, 16)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="652" viewBox="0 0 1000 652" role="img" aria-labelledby="title description">
  <title id="title">${escapeXml(activity.repository)} activity over 30 UTC calendar days</title>
  <desc id="description">${escapeXml(`${totals.commits} commits, ${totals.pullRequestsOpened} PRs opened, ${totals.issuesOpened} issues opened. Updated ${updated} UTC. Bots excluded.`)}</desc>
  <style>
    text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; fill: #172033; }
    .background { fill: #ffffff; stroke: #dce2eb; }
    .panel { fill: #f7f9fc; stroke: #e4e9f1; }
    .muted { fill: #526179; }
    .heading { font-size: 24px; font-weight: 700; }
    .label { font-size: 15px; font-weight: 600; }
    .small { font-size: 12px; }
    .number { font-size: 32px; font-weight: 700; }
    @media (prefers-color-scheme: dark) {
      text { fill: #e6edf3; }
      .background { fill: #0d1117; stroke: #30363d; }
      .panel { fill: #161b22; stroke: #30363d; }
      .muted { fill: #a5b2c5; }
    }
  </style>
  <rect x="1" y="1" width="998" height="650" rx="14" class="background"/>
  ${text(24, 39, 'Last 30 days · bots excluded', 'heading')}
  ${cards}
  ${text(24, 206, 'Daily activity', 'label')}${legend}
  ${peak}
  <path d="M 40 ${chartBottom} H 970" stroke="#8795a8" stroke-opacity="0.4"/>
  ${bars}
  ${text(48, 385, daily[0].date, 'muted small')}
  ${text(969, 385, daily[29].date, 'muted small', 'text-anchor="end"')}
  ${text(24, 425, 'Top contributors', 'label')}
  ${people || text(40, 462, 'No activity in this period.', 'muted label')}
  ${text(24, 599, `Commits on ${activity.branch} · PRs and issues repository-wide`, 'muted small')}
  ${text(24, 626, `Updated ${updated} UTC`, 'muted small')}
</svg>\n`
}

async function main () {
  const activity = await collectActivity(createClient(process.env.GITHUB_TOKEN),
    process.env.GITHUB_REPOSITORY ?? '', process.env.ACTIVITY_BRANCH)
  const output = resolve(process.env.ACTIVITY_OUTPUT ?? '/tmp/repository-activity')
  await mkdir(output, { recursive: true })
  await writeFile(resolve(output, 'activity.svg'), renderActivity(activity))
  await writeFile(resolve(output, 'activity.json'), `${JSON.stringify(activity, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`Repository activity generation failed: ${error.message}`)
    process.exitCode = 1
  })
}
