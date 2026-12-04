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

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { type BenchmarkEntry } from './report'

interface HistoryEntry {
  runId: string
  sha: string
  date: string
  metrics: BenchmarkEntry[]
}

interface History {
  version: 1
  entries: HistoryEntry[]
}

interface Args {
  current: string
  history: string
  out?: string
  threshold: number
  minDelta: number
  save: boolean
  runId: string
  sha: string
  maxEntries: number
}

function parseArgs (argv: string[]): Args {
  const get = (name: string): string | undefined => {
    const i = argv.indexOf(`--${name}`)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const num = (name: string, def: number, isValid: (v: number) => boolean): number => {
    const raw = get(name)
    if (raw === undefined) return def
    const v = Number(raw)
    if (!Number.isFinite(v) || !isValid(v)) throw new Error(`Invalid --${name}: ${raw}`)
    return v
  }
  const current = get('current')
  const history = get('history')
  if (current === undefined || history === undefined) {
    throw new Error(
      'Usage: compare --current <benchmark.json> --history <history.json> [--out <comparison.md>] [--run-id <id>] [--threshold 1.3] [--min-delta 1]\n' +
        '       compare --current <benchmark.json> --history <history.json> --save --run-id <id> --sha <sha> [--max-entries 120]'
    )
  }
  return {
    current,
    history,
    out: get('out'),
    threshold: num('threshold', 1.3, (v) => v > 0),
    minDelta: num('min-delta', 1, (v) => v >= 0),
    save: argv.includes('--save'),
    runId: get('run-id') ?? '',
    sha: get('sha') ?? '',
    maxEntries: num('max-entries', 120, (v) => Number.isInteger(v) && v > 0)
  }
}

/**
 * An unreadable history is reported and replaced by an empty one, so a single bad file
 * does not block comparisons and new entries until the cache is evicted.
 */
function readHistory (path: string): { history: History, problem?: string } {
  const empty: History = { version: 1, entries: [] }
  if (!existsSync(path)) return { history: empty }
  try {
    const history = JSON.parse(readFileSync(path, 'utf8')) as History
    if (history.version !== 1 || !Array.isArray(history.entries)) {
      return { history: empty, problem: 'unsupported history format' }
    }
    return { history }
  } catch (err: any) {
    return { history: empty, problem: String(err?.message ?? err) }
  }
}

function runLink (runId: string): string {
  const server = process.env.GITHUB_SERVER_URL
  const repo = process.env.GITHUB_REPOSITORY
  return server !== undefined && repo !== undefined ? `[${runId}](${server}/${repo}/actions/runs/${runId})` : runId
}

/**
 * The baseline is the latest entry by run, even when it was measured on the same commit:
 * entries are appended only by successful scheduled runs, in run order.
 */
function compare (current: BenchmarkEntry[], history: History, args: Args, problem?: string): string {
  const { threshold, minDelta } = args
  const baseline = history.entries.findLast((entry) => entry.runId !== args.runId)
  if (baseline === undefined) {
    const why =
      problem !== undefined
        ? `The history could not be read (${problem}), so`
        : 'No nightly baseline is available yet, so'
    return `### Comparison with nightly baseline\n\n${why} there is nothing to compare with.\n`
  }
  const base = new Map(baseline.metrics.map((m) => [m.name, m.value]))
  const rows: string[] = []
  const flagged: string[] = []
  let compared = 0
  for (const m of current) {
    const b = base.get(m.name)
    if (b === undefined) {
      rows.push(`| \`${m.name}\` | – | ${m.value.toFixed(2)} | new |`)
      continue
    }
    if (b <= 0) {
      rows.push(`| \`${m.name}\` | ${b.toFixed(2)} | ${m.value.toFixed(2)} | – |`)
      continue
    }
    // Drop floating-point noise at the boundaries of the decimal thresholds.
    const ratio = Number((m.value / b).toPrecision(15))
    const delta = Number((m.value - b).toPrecision(15))
    compared++
    // Sub-millisecond jitter easily exceeds the ratio on fast metrics, so require an absolute rise too.
    const over = ratio > threshold && delta >= minDelta
    if (over) flagged.push(`${m.name}: ${b.toFixed(2)} → ${m.value.toFixed(2)} ms (×${ratio.toFixed(2)})`)
    rows.push(`| \`${m.name}\` | ${b.toFixed(2)} | ${m.value.toFixed(2)} | ${over ? '⚠️ ' : ''}${ratio.toFixed(2)} |`)
  }
  let comparisonStatus = 'No metric had a positive nightly baseline for comparison.'
  if (compared > 0) {
    comparisonStatus = flagged.length > 0 ? `**${flagged.length} metric(s) flagged.**` : 'No metric flagged.'
  }
  const lines = [
    '### Comparison with nightly baseline',
    '',
    `Baseline: nightly run ${runLink(baseline.runId)} on \`${baseline.sha.slice(0, 10)}\` (${baseline.date.slice(0, 10)}). ` +
      `Ratios above ${threshold.toFixed(2)} with a rise of at least ${minDelta} ms are flagged with ⚠️. ` +
      'Shared CI runners are noisy, so this is advisory.',
    '',
    comparisonStatus,
    '',
    '| Metric | baseline, ms | current, ms | ratio |',
    '|---|---:|---:|---:|',
    ...rows
  ]
  if (process.env.GITHUB_ACTIONS === 'true') {
    for (const f of flagged) console.log(`::warning title=Perf regression::${f}`)
  }
  return lines.join('\n') + '\n'
}

function main (): void {
  const args = parseArgs(process.argv.slice(2))
  const current = JSON.parse(readFileSync(args.current, 'utf8')) as BenchmarkEntry[]
  const { history, problem } = readHistory(args.history)
  if (problem !== undefined) console.warn(`perf: ignoring unreadable history ${args.history}: ${problem}`)

  // `--save` alone only appends, so a run that compares and then saves reports and warns once.
  if (!args.save || args.out !== undefined) {
    const report = compare(current, history, args, problem)
    console.log(report)
    if (args.out !== undefined) writeFileSync(args.out, report)
  }

  if (args.save) {
    if (args.runId === '' || args.sha === '') throw new Error('--save requires --run-id and --sha')
    if (history.entries.some((entry) => entry.runId === args.runId)) {
      console.log(`perf: run ${args.runId} is already in ${args.history}`)
      return
    }
    history.entries.push({ runId: args.runId, sha: args.sha, date: new Date().toISOString(), metrics: current })
    history.entries = history.entries.slice(-args.maxEntries)
    mkdirSync(dirname(args.history), { recursive: true })
    writeFileSync(args.history, JSON.stringify(history, undefined, 2))
    const githubOutput = process.env.GITHUB_OUTPUT
    if (githubOutput !== undefined && githubOutput !== '') appendFileSync(githubOutput, 'appended=true\n')
    console.log(`perf: appended run ${args.runId} to ${args.history} (${history.entries.length} entries)`)
  }
}

main()
