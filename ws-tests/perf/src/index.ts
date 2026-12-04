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

import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { configFromEnv, createPerfContext } from './context'
import { type BenchmarkEntry } from './report'
import { scenarios, type Operation, type Scenario } from './scenarios'
import { computeStats, type Stats } from './stats'

interface Options {
  iterations: number
  warmup: number
  rounds: number
  outDir: string
  filter?: RegExp
}

function optionsFromEnv (): Options {
  const num = (name: string, def: number): number => {
    const v = Number(process.env[name])
    return Number.isFinite(v) && v > 0 ? v : def
  }
  const rawRounds = process.env.PERF_ROUNDS
  const rounds = rawRounds === undefined || rawRounds === '' ? 3 : Number(rawRounds)
  if (!Number.isSafeInteger(rounds) || rounds <= 0) {
    throw new Error(`Invalid PERF_ROUNDS: ${rawRounds}. Expected a positive safe integer.`)
  }
  return {
    iterations: num('PERF_ITERATIONS', 300),
    warmup: num('PERF_WARMUP', 20),
    rounds,
    outDir: process.env.PERF_OUTPUT_DIR ?? 'perf-results',
    filter:
      process.env.PERF_FILTER !== undefined && process.env.PERF_FILTER !== ''
        ? new RegExp(process.env.PERF_FILTER)
        : undefined
  }
}

interface ScenarioResult {
  name: string
  description: string
  stats?: Stats
  skipped?: boolean
  error?: string
}

const fmt = (v: number): string => v.toFixed(2)

async function main (): Promise<void> {
  const opts = optionsFromEnv()
  const config = configFromEnv()
  const selected = scenarios.filter((s) => opts.filter === undefined || opts.filter.test(s.name))

  console.log(
    `perf: ${selected.length} scenarios, iterations=${opts.iterations}, rounds=${opts.rounds}, warmup=${opts.warmup}`
  )
  const ctx = await createPerfContext(config)

  const prepared: Array<{ scenario: Scenario, op: Operation, samples: number[], total: number }> = []
  const results = new Map<string, ScenarioResult>()

  for (const scenario of selected) {
    try {
      const op = await scenario.prepare(ctx)
      if (op === undefined) {
        results.set(scenario.name, { name: scenario.name, description: scenario.description, skipped: true })
        continue
      }
      for (let i = 0; i < opts.warmup; i++) await op()
      const total = Math.max(1, Math.round(opts.iterations * (scenario.weight ?? 1)))
      prepared.push({ scenario, op, samples: [], total })
    } catch (err: any) {
      results.set(scenario.name, {
        name: scenario.name,
        description: scenario.description,
        error: String(err?.message ?? err)
      })
    }
  }

  // Interleave scenarios across rounds so short-lived noise on the runner
  // (GC, noisy neighbours) is spread over all scenarios instead of hitting one.
  const activeRounds = prepared.reduce((max, p) => Math.max(max, Math.min(p.total, opts.rounds)), 0)
  for (let round = 0; round < activeRounds; round++) {
    for (const p of prepared) {
      if (results.has(p.scenario.name)) continue // failed in a previous round
      try {
        // Spread `total` samples over the rounds, e.g. 10 over 3 rounds as 4, 3, 3.
        const inRound = Math.floor(p.total / opts.rounds) + (round < p.total % opts.rounds ? 1 : 0)
        for (let i = 0; i < inRound; i++) {
          const st = performance.now()
          await p.op()
          p.samples.push(performance.now() - st)
        }
      } catch (err: any) {
        results.set(p.scenario.name, {
          name: p.scenario.name,
          description: p.scenario.description,
          error: String(err?.message ?? err)
        })
      }
    }
  }

  for (const p of prepared) {
    if (results.has(p.scenario.name)) continue
    results.set(p.scenario.name, {
      name: p.scenario.name,
      description: p.scenario.description,
      stats: computeStats(p.samples)
    })
  }

  const ordered = selected.map((s) => results.get(s.name)).filter((r): r is ScenarioResult => r !== undefined)
  writeReports(opts, ordered)

  const failed = ordered.filter((r) => r.error !== undefined)
  if (failed.length > 0) {
    for (const f of failed) console.error(`perf: scenario ${f.name} failed: ${f.error}`)
    process.exitCode = 1
  }
}

function writeReports (opts: Options, results: ScenarioResult[]): void {
  mkdirSync(opts.outDir, { recursive: true })

  const benchmark: BenchmarkEntry[] = []
  for (const r of results) {
    if (r.stats === undefined) continue
    const extra = `n=${r.stats.count} mean=${fmt(r.stats.mean)} p90=${fmt(r.stats.p90)} p99=${fmt(r.stats.p99)} max=${fmt(r.stats.max)}`
    benchmark.push({ name: `${r.name} p50`, unit: 'ms', value: Number(fmt(r.stats.p50)), extra })
    benchmark.push({ name: `${r.name} p95`, unit: 'ms', value: Number(fmt(r.stats.p95)), extra })
  }

  const lines = [
    '| Scenario | n | p50, ms | p90, ms | p95, ms | p99, ms | max, ms |',
    '|---|---:|---:|---:|---:|---:|---:|'
  ]
  for (const r of results) {
    if (r.stats !== undefined) {
      const s = r.stats
      lines.push(
        `| \`${r.name}\` | ${s.count} | ${fmt(s.p50)} | ${fmt(s.p90)} | ${fmt(s.p95)} | ${fmt(s.p99)} | ${fmt(s.max)} |`
      )
    } else if (r.skipped === true) {
      lines.push(`| \`${r.name}\` | – | skipped | | | | |`)
    } else {
      lines.push(`| \`${r.name}\` | – | ❌ ${r.error ?? 'error'} | | | | |`)
    }
  }
  const summary = lines.join('\n') + '\n'

  writeFileSync(
    join(opts.outDir, 'results.json'),
    JSON.stringify(
      { date: new Date().toISOString(), options: { ...opts, filter: opts.filter?.source }, results },
      undefined,
      2
    )
  )
  writeFileSync(join(opts.outDir, 'benchmark.json'), JSON.stringify(benchmark, undefined, 2))
  writeFileSync(join(opts.outDir, 'summary.md'), summary)
  console.log('\n' + summary)
}

void main().catch((err) => {
  console.error(err)
  process.exit(1)
})
