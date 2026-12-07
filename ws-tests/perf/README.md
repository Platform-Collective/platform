# Perf scenarios

Set of core platform scenarios used to track performance regressions.
It is a plain Node script, not a test suite: it measures and reports, but it never fails because something got slower.
Invalid configuration, setup errors, and scenario failures produce a non-zero exit code.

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
| `PERF_ROUNDS` | `3` | Positive safe integer. Scenarios are interleaved over this many rounds to spread runner noise |
| `PERF_WARMUP` | `20` | Unmeasured calls per scenario before measuring |
| `PERF_FILTER` | – | Regexp; run only matching scenarios, e.g. `^rest\.find` |
| `PERF_OUTPUT_DIR` | `perf-results` | Output folder |
| `PERF_URL` | `http://huly.local:8083` | Front URL |
| `PERF_EMAIL` / `PERF_PASSWORD` | `user1` / `1234` | Account |
| `PERF_WORKSPACE` | `api-tests` | Main workspace |
| `PERF_REGION_WORKSPACE` | `api-tests-cr` | Second-region workspace, empty to skip `region.*` |
| `PERF_WRITE_WORKSPACE` | `perf-write` | Disposable workspace for write scenarios, empty to skip them. Must differ from both read workspaces |
| `PERF_SECRET` | `secret` | Server secret, used only to create the Employee mixin during setup |

## Adding a scenario

Add an entry to `src/scenarios.ts`. `prepare()` runs once (not measured) and returns the operation that is measured on each sample.
Return `undefined` from `prepare()` to skip the scenario in environments where it does not apply.
Use `weight` < 1 for slow or write-heavy operations.
Scenarios that write data must use `PERF_WRITE_WORKSPACE` (see `rest.tx.create-remove`) and clean up after themselves, even on errors, so read scenarios always measure the same dataset.

Keep scenario names stable: they are the keys of the history.

## CI

`.github/workflows/perf.yml`:

- **nightly on `develop`**: if the suite succeeds, appends results to the history (stored in the Actions cache). The job summary shows the comparison with the newest earlier nightly;
- **PR with the `perf` label**: shows results and any available nightly comparison in the job summary. The sticky comment requires write access. For fork PRs with a read-only token, use the job summary (or the `perf-results` artifact);
- **manual** (`workflow_dispatch`) with custom iterations and filter. Manual runs use a separate concurrency group and never update the baseline.

Latency alerts never fail the job, but setup and scenario errors do. Keep this check optional in branch protection.

### Comparison with the baseline

`src/compare.ts` compares `benchmark.json` with the nightly baseline. It flags a metric in the report and as a workflow warning when its ratio to the baseline is above 1.30 and it rose by at least 1 ms (`--threshold`, `--min-delta`). The warning is advisory.

The baseline is a successful scheduled run from the restored history, even if it measured the same commit. Nightlies are ordered by run number, not by the time they were saved: scheduled runs use the newest earlier nightly (`--run-number`), while PR and manual runs use the newest one available. A late retry of an old nightly therefore never replaces a newer baseline. History keeps the 120 newest successful scheduled runs on `develop` by run number, with one entry per run ID across retries. The report indicates when a baseline is unavailable or none of the current metrics have a positive baseline value.

```bash
# compare and write the report
node lib/compare.js --current perf-results/benchmark.json --history ../perf-history/history.json --out perf-results/comparison.md
# append the run to the history (no report)
node lib/compare.js --current perf-results/benchmark.json --history ../perf-history/history.json --save --run-id 123 --run-number 45 --sha abc
```

`rushx build && rushx test` runs the tests of baseline selection and history retention. They do not need the ws-tests stack.

## Roadmap

- A/B in one job: run the same scenarios against `develop` and the PR on the same runner and compare the two runs (removes most runner noise);
- seeded workspace of fixed size (issues, documents, messages) for scenarios on realistic data volumes;
- websocket scenarios: connect + model load, tx → subscriber event latency;
- server-side timings from tracing next to client-side numbers;
- dedicated runner for stable numbers.
