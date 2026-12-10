# Repository activity

The README activity card is generated directly from GitHub's REST API by
[Repository activity](../.github/workflows/repository-activity.yml). It needs no
external statistics service, package installation, or personal access token.

## Setup

1. Merge the workflow and generator into the repository's **default branch**.
   Scheduled workflows run from that branch, even though commits are measured on `develop`.
2. In **Actions → Repository activity → Run workflow**, select the default branch
   and run once to create the `stats` branch and initialize the README image.
3. Subsequent runs are scheduled for 03:23 UTC daily. GitHub may delay scheduled runs.

Until the first successful publication, the README image URL will not exist.
The workflow can also be run manually from another branch to test generation;
publication is restricted to the default branch.

The generation job uses read-only repository access. The publication job uses
the automatic `GITHUB_TOKEN` with `contents: write` to create/update `stats`.
Repository/organization rules must allow that token to write to the `stats`
branch. The first commit on `stats` has no parent, so application code and
workflows are not copied there. Later commits preserve other files on that
branch and use a normal, non-forced update. No application branches are changed.

## Metric definitions

- The window starts at 00:00 UTC 29 days before the run date and ends at the
  collection start time: **30 UTC calendar days**, including the partial current day.
- **Commits:** distinct SHAs reachable from `develop`, within the window by
  committer timestamp. Merge commits are included. This measures commit history,
  not push events or when an older commit was first merged into the branch.
- **PRs/issues opened:** items created within the window, across all branches.
  PRs are distinguished from issues using the REST API's `pull_request` field.
- **Closed:** items currently closed whose latest `closed_at` is in the window.
  Closed PRs include merged PRs. Repeated close/reopen events are not counted
  separately; a currently reopened item is not counted as closed.
- **Contributors:** distinct commit authors and newly opened PR/issue authors.
  The top six are ranked by commits + PRs opened + issues opened. This does not
  include reviews, comments, co-author trailers, or credit for closing others' items.
- Accounts identified as GitHub bots or ending in `[bot]` are excluded. For
  PRs/issues this filter is based on the original author, including closed counts.
  Commits without a linked GitHub account use the Git author name; those names
  cannot reliably be deduplicated against linked accounts. Emails are not published.
- The daily chart stacks commits, PRs opened and issues opened, by UTC date.

All result pages are fetched. Issues are selected by `updated_at` and then
filtered by creation/closure time, so closing an older issue is included.
Pages are ordered by creation time so updating an already selected item does
not move it between pages during collection.
Requests have timeouts, bounded retries for network/server/rate-limit failures,
and a 500-page safety limit that fails rather than publishing partial data.

Change `ACTIVITY_BRANCH` in the workflow to measure another branch. If omitted
when running the script locally, it uses the repository's default branch.

## Validation and local generation

Requires Node.js 22 or newer; no dependencies are installed:

```bash
node --test scripts/repository-activity.test.mjs
GITHUB_REPOSITORY=Platform-Collective/platform ACTIVITY_BRANCH=develop \
  ACTIVITY_OUTPUT=/tmp/platform-activity node scripts/repository-activity.mjs
```

For higher API limits, supply `GITHUB_TOKEN` through the environment. The script
only reads GitHub and writes `activity.svg` and `activity.json` to the output
directory. It does not publish or make Git commits. The JSON contains aggregate
counts and contributor display names, not raw API responses or credentials.

## Troubleshooting

Check the timestamp on the card and the workflow run logs. On collection failure,
the publication job is skipped and the previous image/timestamp remain intact.
The generated files are also retained as a workflow artifact for seven days.

If the artifact is current but the README image is stale, compare the raw image
with the README: GitHub's image proxy may cache the README copy. If publication
fails, check branch rules and the repository's Actions permissions. After fixing
the cause, rerun the workflow from the default branch. Scheduled workflows may
need enabling in forks; GitHub also disables schedules in inactive public
repositories after 60 days without repository activity.
