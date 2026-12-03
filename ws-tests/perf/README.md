# Perf scenarios

Set of core platform scenarios used to track performance regressions.
It is a plain Node script, not a test suite: it measures and reports, but it never fails because something got slower.
It exits with a non-zero code only when a scenario is broken functionally (throws).

## Running locally

```bash
cd ws-tests
./prepare.sh                      # start the ws-tests stack and create workspaces
./tool.sh create-workspace perf-write email:user1   # disposable workspace for write scenarios
./tool.sh assign-workspace user1 perf-write
cd perf
rushx build && rushx perf
```

Results are written to `perf-results/`:

- `summary.md`: table with p50/p90/p95/p99/max per scenario;
- `benchmark.json`: p50 and p95 per scenario as a flat list of metrics, the input of `compare`;
- `results.json`: full stats and run options.

### Environment

| Variable | Default | Meaning |
|---|---|---|
| `PERF_ITERATIONS` | `300` | Samples per scenario (multiplied by the scenario `weight`), spread over the rounds: 10 over 3 rounds is 4, 3, 3 |
| `PERF_ROUNDS` | `3` | Scenarios are interleaved over this many rounds to spread runner noise |
| `PERF_WARMUP` | `20` | Unmeasured calls per scenario before measuring |
| `PERF_FILTER` | – | Regexp; run only matching scenarios, e.g. `^rest\.find` |
| `PERF_OUTPUT_DIR` | `perf-results` | Output folder |
| `PERF_URL` | `http://huly.local:8083` | Front URL |
| `PERF_EMAIL` / `PERF_PASSWORD` | `user1` / `1234` | Account |
| `PERF_WORKSPACE` | `api-tests` | Main workspace |
| `PERF_REGION_WORKSPACE` | `api-tests-cr` | Second-region workspace, empty to skip `region.*` |
| `PERF_WRITE_WORKSPACE` | `perf-write` | Disposable workspace for write scenarios, empty to skip them. Must differ from both read workspaces |
| `PERF_SECRET` | `secret` | Server secret, used only to create the Employee mixin during setup |

## Generating data

`src/seed-workspace.ts` fills a disposable workspace with tracker data of a chosen size, for manual checks and for scenarios on realistic volumes. It creates:

- employees;
- one tracker project (`SEED`) with components;
- issues with a random assignee and component;
- a change history of a few assignee changes per issue (`TxUpdateDoc` rows in `tx`).

Seeding is incremental: it only adds what is missing up to the requested counts, so you can grow a workspace step by step or resume a partial run.

```bash
cd ws-tests
./tool.sh create-workspace perf-seed email:user1      # MongoDB region
# or, for CockroachDB: ./tool-europe.sh create-workspace perf-seed email:user1 --region europe
./tool.sh assign-workspace user1 perf-seed
cd perf
rushx build && SEED_USERS=500 SEED_ISSUES=5000 rushx seed
```

| Variable | Default | Meaning |
|---|---|---|
| `SEED_WORKSPACE` | `perf-seed` | Target workspace. Must not be `api-tests` / `api-tests-cr` |
| `SEED_USERS` | `100` | Employees |
| `SEED_ISSUES` | `1000` | Issues |
| `SEED_UPDATES` | `3` | Assignee changes per issue |
| `SEED_COMPONENTS` | `10` | Components |
| `SEED_CONCURRENCY` | `2` | Parallel requests |

The `PERF_URL`, `PERF_EMAIL`, `PERF_PASSWORD` and `PERF_SECRET` variables are reused.

Keep `SEED_CONCURRENCY` low. The transactor's PostgreSQL/CockroachDB pool has 10 connections, and with per-request connection reservation (`USE_RESERVE_CTX`, on by default) a request can hold more than one. Around 16 concurrent tx requests to one workspace can exhaust the pool and hang that workspace until the transactor is restarted.

## Adding a scenario

Add an entry to `src/scenarios.ts`. `prepare()` runs once (not measured) and returns the operation that is measured on each sample.
Return `undefined` from `prepare()` to skip the scenario in environments where it does not apply.
Use `weight` < 1 for slow or write-heavy operations.
Scenarios that write data must use `PERF_WRITE_WORKSPACE` (see `rest.tx.create-remove`) and clean up after themselves, even on errors, so read scenarios always measure the same dataset.

Keep scenario names stable: they are the keys of the history.

## CI

`.github/workflows/perf.yml`:

- **nightly on `develop`**: if the suite succeeds, appends results to the history (stored in the Actions cache). The job summary shows the comparison with the previous nightly;
- **PR with the `perf` label**: compares results with the latest nightly in the job summary. The sticky comment requires write access. For fork PRs with a read-only token, use the job summary (or the `perf-results` artifact);
- **manual** (`workflow_dispatch`) with custom iterations and filter. Manual runs never update the baseline.

Latency alerts never fail the job, but setup and scenario errors do. Keep this check optional in branch protection.

### Comparison with the baseline

`src/compare.ts` compares `benchmark.json` with the latest entry of the history. It flags a metric (in the report and as a workflow warning) when its ratio to the baseline is above 1.30 and it rose by at least 1 ms, so sub-millisecond jitter on fast metrics is not flagged (`--threshold`, `--min-delta`). It never fails the job.

The baseline is the latest successful scheduled run by run order, even if it was measured on the same commit. Entries are appended only by successful scheduled runs on `develop`, and the history keeps the last 120 of them. When there is no history yet (for example, after a cache eviction) or it cannot be read, the report says so and the next successful nightly starts a new history.

```bash
# compare and write the report
node lib/compare.js --current perf-results/benchmark.json --history ../perf-history/history.json --out perf-results/comparison.md
# append the run to the history (no report)
node lib/compare.js --current perf-results/benchmark.json --history ../perf-history/history.json --save --run-id 123 --sha abc
```

## Roadmap

- A/B in one job: run the same scenarios against `develop` and the PR on the same runner and compare the two runs (removes most runner noise);
- seeded workspace of fixed size (issues, documents, messages) for scenarios on realistic data volumes;
- websocket scenarios: connect + model load, tx → subscriber event latency;
- server-side timings from tracing next to client-side numbers;
- dedicated runner for stable numbers.
