# TASK-SW1: CI finishes and tells the truth

Status: Review (needs one real CI run). Plan: `.omc/plans/solid-website.yaml`, tracer SW1. Bead: dcm-a47p.

## Goal
The "Playwright e2e" job was cancelled at its 30-minute limit on every recent `master` run, so CI never said whether the suite passes.
Four unit tests failed on a busy machine only.

## What changed
- **`.github/workflows/ci.yml`**: job `e2e-run` runs the suite in nine jobs, each with its own backend: `chromium` in 8 shards
  (`--no-deps`), and `read-only-mode.spec.ts` alone (`--project=read-only`). Reports upload as `playwright-report-<job>`. Job `e2e` keeps the
  old name "Playwright e2e (local Convex backend)" and passes only when all nine did. The `checks` limit goes from 15 to 25 minutes (it took 12).
- **`playwright.config.ts`**, with `CI` set only: `maxFailures` 10, `globalTimeout` 22 minutes, 10 minutes for the build, and the list
  reporter beside the HTML one. Without `CI` nothing changes.
- **Unit tests**:
  - `combat-map-painter`, "cells of 48 and below": one paint per cell size (it repainted the map inside a `filter` callback).
  - `combat-map-paint-worker`, both scales: the top left 6 x 6 squares at k = 1 (every hand-painted square is in it) and 3 x 3 at k = 2,
    instead of 14 x 10 twice.
  - `painter-blend`, "costs little": counts `Math.*` calls (deterministic) instead of time; limit 1.4 x, today 1.28 x.
  - `walls-bench`: the same count per segment, for the movement grid and for one view, plus wide time limits (1500 ms). The planned
    30 ms is printed, no longer enforced.

## Numbers behind 8 shards
CI run 51657911484 (2026-12-24): 2 min 53 s from job start to the first test (build 84 s), then 240 test attempts in 24.5 minutes (6.1 s
each, rising to 7). 61 to 65 tests a shard: about 10 minutes; 19 at 15 s a test.

## Verification
- Every matrix entry's arguments, read from the parsed YAML, run with `--list`: 65 + 61 + 63 + 63 + 65 + 62 + 61 + 62 + 1 = 503 tests, the
  same set as the full list, none twice, no file split over two jobs.
- Temporary changes to the source each failed the matching test: eight blend taps, a noise sample per tap, the worker painting k = 2 at 48 px,
  line widths scaling below 48 px, a wall index or query that ignores position, one more pass over the wall squares.
- The four files pass three times in a row (47 tests each) at a load average of 41 to 44 on 16 cores; the reworked tests took at most 4 s of
  the 15 s limit. eslint (touched files) and typecheck are clean.

## Only a real CI run can show
Times per shard (specs after the first 240 or so never ran in CI), whether later specs pass there, that no spec relied on state left by a spec now
in another shard, and the upload and summary jobs themselves.
