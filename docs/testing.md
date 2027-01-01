# Testing

## Commands

```bash
pnpm install          # also installs the git hooks (prepare script)
pnpm lint             # ESLint
pnpm typecheck        # tsc --noEmit, includes convex/
pnpm test             # vitest: unit (jsdom) and convex (convex-test) projects
pnpm e2e:setup        # once per checkout: configure the local e2e Convex backend
pnpm test:e2e         # Playwright; starts the local backend and an e2e build itself
pnpm test:e2e tests/e2e/auth.spec.ts   # a single spec
```

Playwright needs Chromium and its system libraries:
`pnpm exec playwright install chromium`, then
`sudo pnpm exec playwright install-deps chromium`.

## E2E setup

The e2e tests never touch a cloud deployment. They run against the project's
local, account-free Convex backend (`CONVEX_AGENT_MODE=anonymous`, deployment
`anonymous-agent`, state in `.convex/local/default/`).

`pnpm e2e:setup` (idempotent) writes `.env.e2e.local` (git-ignored) with a
random `E2E_AUTH_SECRET`, pushes the functions once, and sets the backend's
env vars: `E2E_AUTH_ENABLED`,
`E2E_AUTH_SECRET`, `SITE_URL`, and a freshly generated `JWT_PRIVATE_KEY` /
`JWKS` pair. No real secret is needed anywhere.

It also turns on the Lorekeeper's fake model (`LOREKEEPER_FAKE_MODEL=true`,
honoured only on this local backend; `convex/lib/claude.ts` `fakeEvents`) and
ingests the invented mini-book as the core book, so Lorekeeper specs need no
setup of their own; rerun `pnpm e2e:setup` once per checkout after pulling. A
question containing `FAKE-FAIL` makes the fake model's stream fail
(`overloaded_error`), which ends the answer `LOREKEEPER_FAILED` and shows the
error card with Try again (`tests/e2e/visual/D13-L6.spec.ts`). The combat map
generator and photo import never use the fake model.

**Accounts.** Sign-up is open, so no email is listed anywhere. The fixed
test sign-in accounts (verified, no password, like a Google user):

| Email | Sign-in method | Used by |
|---|---|---|
| `e2e-gm@example.test` | test sign-in | the GM in most specs |
| `e2e-player@example.test` | test sign-in | the first player |
| `e2e-player2@example.test` | test sign-in | the second player / outsider (lorekeeper-shell, notes-*, visual/D11-N6) |

**Password sign-ups use a fresh, unique email per test** (for example
`` `signup-${crypto.randomUUID().slice(0, 8)}@example.test` ``), sign up through
Create account and enter the emailed code (below). Never reuse a fixed email
for a password account: a rerun on the same backend would hit EMAIL_TAKEN, and
two specs would depend on each other's password. A test sign-in user that later
creates a password account is linked to the same user (J5, `tests/e2e/auth.spec.ts`).
The browser specs of open sign-up are `tests/e2e/signup.spec.ts` (code, wrong
code, short password, existing email, reset), `tests/e2e/players.spec.ts`
(invite and join code for a brand-new password account) and
`tests/e2e/auth-session-ended.spec.ts`.

Sign-up and reset codes on the e2e backend: no email is sent and each code is
random (Convex Auth looks codes up by hash with `unique()`, so one fixed code
shared by two pending sign-ups broke verification). The fake sender stores
`{ email, code }` in the `e2eCodes` table (one row per email); a spec reads it
with `readEmailedCode(email)` from `tests/e2e/fixtures.ts`, which calls
`GET <convex site>/e2e/code?email=&secret=`. The route answers 404 unless the
e2e rails are open (`isE2EDeployment`, `E2E_AUTH_ENABLED=true`, matching
`E2E_AUTH_SECRET`). Never hard-code a code in a spec.

`pnpm test:e2e` then starts two servers (see `playwright.config.ts`):

1. `node scripts/convex-e2e.mjs dev`: the local backend with live function
   pushes. The wrapper always passes `--env-file .env.e2e.local` and restores
   `.env.local` (your cloud deployment) whenever the Convex CLI rewrites it.
2. `node scripts/e2e-next.mjs`: `next build` + `next start` with the test
   sign-in form enabled (`NEXT_PUBLIC_E2E_AUTH=true`).

`tests/e2e/global-setup.ts` refuses to run against anything but a local
backend URL. It then prunes old campaigns (`e2e:pruneCampaigns`, dcm-j91a): the
e2e backend lifts the campaign caps, so `campaigns.create` reads every live
campaign, and the shared test GM keeps every campaign each run creates. With
4,700 of them a create took ~1.9 s on a quiet machine and over 5 s on a loaded
one, and specs that start a campaign through the UI timed out on "Creating…".
Every live campaign created more than an hour ago is soft-deleted (500 at once,
the rest in the background). Deleted campaigns still take disk space; to start
from an empty backend, stop the e2e servers, delete `.convex/local/default/`
and rerun `pnpm e2e:setup`.

## Ports and parallel runs

| Variable            | Default | Used for                                             |
| ------------------- | ------- | ---------------------------------------------------- |
| `E2E_PORT`          | 3000    | Next.js e2e server                                   |
| `E2E_CONVEX_PORT`   | 3212    | local Convex backend; its site proxy uses port + 1   |
| `E2E_REUSE_SERVERS` | unset   | `1` reuses servers already listening on those ports  |

```bash
E2E_PORT=<port> E2E_CONVEX_PORT=<port> pnpm test:e2e  # worktrees: ports from pnpm worktree:setup
```

- Each Next port builds into its own directory: `.next-e2e` for 3000,
  `.next-e2e-<port>` otherwise, so parallel builds never collide.
  `next build` adds the directory's type globs to `tsconfig.json`;
  `scripts/e2e-next.mjs` removes that addition after the build.
- Before starting, the run checks that all three ports are free. If one is
  taken (typically a stale server from an interrupted run) it stops with the
  owning PID and command, for example:

  ```text
  E2E ports are taken, most likely by a stale server from an earlier run:
    port 3212, local Convex backend (E2E_CONVEX_PORT), is already in use:
      PID 263044: /home/.../convex-local-backend --port 3212 ...
  Then either:
    - stop it: kill 263044
    - run on other ports: E2E_PORT=<port> E2E_CONVEX_PORT=<port> pnpm test:e2e  # worktrees: ports from pnpm worktree:setup
    - reuse running servers on purpose: E2E_REUSE_SERVERS=1 pnpm test:e2e
  ```

  Reusing is opt-in because a leftover backend no longer receives function
  pushes and a leftover Next server may be an old build.
  `node scripts/e2e-ports.mjs check next convex convexSite` runs the same
  check by hand.
- `scripts/convex-e2e.mjs` forwards SIGINT/SIGTERM to the Convex CLI as SIGINT
  (the only signal on which it stops its backend), so stopping the wrapper no
  longer leaves a backend behind.
- **One checkout = one backend database.** The backend's state lives in
  `.convex/local/default/` and the Convex CLI has no option to move it, so two
  runs from the same checkout share one database even on different ports.
  For truly parallel runs (e.g. several agents) use separate git worktrees,
  each with its own `pnpm install`, `pnpm e2e:setup`, `E2E_PORT` and
  `E2E_CONVEX_PORT`.
- The backend port is stored in `.convex/local/default/config.json` by the
  last run. `SITE_URL` (OAuth redirects, and the only origin the owner's
  export download allows in CORS) follows `E2E_PORT`: `pnpm e2e:setup` sets
  it, and `tests/e2e/global-setup.ts` sets it again at the start of every run
  whose `E2E_PORT` differs, so a run on another port can still download the
  export (`read-only-mode.spec.ts`).

### Running e2e on a loaded machine

`pnpm test:e2e` builds Next.js before the first test, which can take minutes
when the host is busy. Start the two servers by hand instead (commands in
`docs/performance.md`, "Start the e2e stack"), keep their PIDs, and run
Playwright against them with `E2E_REUSE_SERVERS=1`:

```bash
E2E_PORT=<next> E2E_CONVEX_PORT=<convex> E2E_REUSE_SERVERS=1 pnpm exec playwright test tests/e2e/<spec>.spec.ts
```

If the build fails with "next/font/google queries have exactly one entry", the
Google-font cache in `.next-e2e-<port>` is broken: delete that directory and
build again (outside the sandbox).

### Read-only mode runs last

`read-only-mode.spec.ts` turns app-wide read-only mode on in the shared e2e
backend. While it is on, every other spec's writes fail with `READ_ONLY_MODE`,
so with `--workers=2` it broke whichever spec ran beside it. It therefore runs
in its own Playwright project, `read-only`, which is the teardown of the main
project `chromium` (`playwright.config.ts`):

- It starts only after every `chromium` test has finished, whatever
  `--workers` is, and also when some of them failed. `pnpm test:e2e` still
  runs everything.
- Playwright does not apply file filters to a teardown, so a run of any other
  spec (`playwright test tests/e2e/<spec>.spec.ts`) also runs it at the end.
  Add `--no-deps` to leave it out.
- Running it alone (`playwright test tests/e2e/read-only-mode.spec.ts`) runs
  only it.
- A dependency (`dependencies: ["chromium"]`) would also have ordered it, but
  it skips the spec when any main test fails and runs the whole suite when you
  ask for this one spec, so the teardown is used instead.

`tests/e2e/global-setup.ts` and the spec's own `afterEach` still turn the mode
off, in case a run is killed while it is on.

## Authorization matrix

Rule 14 and TE2: every public Convex function is called as every role of its
access class, and errors are asserted on `ConvexError.data.code`. The full API
(fields, outcomes, synthesized arguments, pitfalls) is in
`docs/tasks/TASK-D12-H0.md`.

| File | Role |
| --- | --- |
| `tests/convex/authz-matrix.test.ts` | The inventory guard (below). |
| `tests/convex/authz/<area>.entries.ts` | One per area (core, countdowns, characters, play, world, adversaries, combat, sessions, notes, trackers, settings-backup, lorekeeper-*): `{ area, world?, setup?, nameHints?, entries, exempt? }`. |
| `tests/convex/authz/<area>.test.ts` | Three lines, `runMatrix(area)`; one vitest file per area, so areas run in parallel. |
| `tests/convex/authz/harness.ts` | `Entry`, `Area`, `Access`, `Outcome`, the class defaults, `runMatrix`. |
| `tests/convex/authz/world.ts` | `buildWorld()`: GM, playerA (owns characterA), playerB (owns characterB), outsider, a grantee with an `edit` grant, one campaign. |
| `tests/convex/authz/synth.ts` | `synthArgs()`: valid arguments from the function's own validator, plus `NAME_HINTS` for string ids. |
| `tests/convex/authz/inventory.ts` | `publicFunctions()` (found at runtime) and `wrapperOf()` (source scan). |

**Access classes** (each must agree with the function's wrapper): `gm`
(gm* wrappers), `view` and `edit` (campaign* wrappers with `need: "view"` or
`"edit"`), `own`, `scoped` and `user` (user* wrappers on a character, on
another resource, or on the caller's own rows), `maybe` (`maybeUserQuery`).
Each class has default outcomes per role (`anon`, `outsider`, `player`,
`otherPlayer`, `grantee`, `gm`); `scoped` has none, so a `scoped` entry states
anon, outsider, player and gm itself. Outcomes: `UNAUTHENTICATED`,
`NOT_FOUND`, `FORBIDDEN`, `ok`, `null`, `empty`.

**Entry fields**: `fn`, `access`, and optionally `args` (merged over the
synthesized arguments; give values that pass validation, or validation masks
the access rows), `expect` (per-role overrides), `okCodes`, `setup`, `world`,
`knownBug`, `note`.

- `okCodes`: domain codes that still mean "access granted", for example
  `PHOTO_IMPORT_UNAVAILABLE` without `ANTHROPIC_API_KEY`. Never an access code;
  the guard refuses `UNAUTHENTICATED`, `NOT_FOUND` or `FORBIDDEN` there.
- `knownBug: "<bead id>"`: the expectations are correct but the code is not
  yet. File a bead first; the entry runs as one `it.fails` over all its rows
  and turns red once the code is fixed, which tells the fixer to remove it.

**The guard** fails when a public function has no entry (naming it), a listed
name no longer exists, a name is listed twice, an access class disagrees with
the wrapper, a `scoped` entry leaves a role out, an `okCodes` list holds an
access code, an exemption has no reason, or an entries file has no test file.

**Adding a function**: add an entry to its area's `*.entries.ts` (most are one
line, `{ fn: api.fear.adjust, access: "gm" }`), then run
`pnpm vitest run tests/convex/authz/<area>.test.ts tests/convex/authz-matrix.test.ts`.

**Adding an area**: create `tests/convex/authz/<area>.entries.ts` exporting
an `Area` as default (create the area's state in `setup`; `idOf(table)` throws
naming any table the world lacks) and `tests/convex/authz/<area>.test.ts`
with `runMatrix(area)`. The guard loads every `./authz/*.entries.ts` by glob;
there is no shared index to edit.

## Unauthenticated sweep

- `tests/convex/unauthenticated-sweep.test.ts` calls every
  `publicFunctions()` name with synthesized arguments, with no hand-written
  list: signed out it must get `UNAUTHENTICATED` (the `maybe` reads return
  `null`), and as a signed-in stranger it must get `NOT_FOUND`, `FORBIDDEN`,
  `null` or empty, except the user-level functions. A new function is swept
  the day it lands.
- `tests/e2e/unauthenticated.spec.ts`: signed out, every page route redirects
  to `/signin?next=<path>` and the HTML leaks no campaign or character names;
  a signed-in non-member sees "Campaign not found".

## Accessibility and tablet specs

`tests/e2e/a11y-*.spec.ts` (entry, party, play, smoke) and
`tests/e2e/notes-a11y.spec.ts` use `tests/e2e/a11y.ts` (`@axe-core/playwright`):

- `expectNoSeriousA11yViolations(page, { include?, exclude?, reason? })`: axe
  with WCAG 2.0, 2.1 and 2.2 A/AA tags; fails on any serious or critical
  finding. An `exclude` needs a non-empty `reason`. It returns the moderate and
  minor findings; `summarizeViolations` formats them for the task doc.
- `TABLET_VIEWPORTS`: 768x1024 and 1024x768. At each, `expectFitsViewport`
  (no sideways scroll) and `expectTouchTargets(locator)` (at least 44 px).
- A spec that checks several sizes in one page sets each with
  `setScreen(page, viewport)` from `tests/e2e/zoom.ts`: widths up to 1180 px
  (`TOUCH_MAX_WIDTH`) become touch screens at zoom 1, wider ones stay mouse
  screens at 0.8, and `touchFloor(page)` gives the 44 px floor in screen pixels
  for the current size. Take its screenshots with `capture(target, options)`,
  not `screenshot()`: Chromium drops touch emulation before it paints a
  `fullPage` shot or an element taller than the window, so a plain shot shows
  the mouse layout.

## Live-update specs

`tests/e2e/live-*.spec.ts` (dashboard, party, world, combat, sessions, notes)
use `gmAndPlayer()` from `tests/e2e/live.ts`: a fresh campaign, the GM and the
player (`e2e-player@example.test`, owner of characterA) signed in in two
browser contexts, both on the dashboard. Both pages are on the screen under
test before the change, and the change must show on the other one with no
`reload()` and no `waitForTimeout`. Each file raises the test timeout (60 s
or more: two sign-ins plus a join). Call `close()` at the end of each test.

## Error boundaries

`tests/unit/route-error.test.tsx` fails when a directory under `src/app` with
a `page.tsx` lacks an `error.tsx`. `tests/e2e/error-boundary.spec.ts` injects
a failing query and checks that the error screen, not a blank page, shows.

## Unit test timeout policy

`vitest.config.ts` sets one `testTimeout` of 15 s for both projects, and tests
carry no per-test timeouts. A test that comes close is made cheaper first:
render only what is tested, and look elements up by label
(`getByLabelText(name, { selector })`) rather than `getByRole(..., { name })`
over a large tree, which is slow in jsdom (`docs/tasks/TASK-D12-H3.md`). The
limit is the headroom, not the fix.

A performance test counts work instead of time where it can: a time limit close
to the real time fails on a busy machine. `tests/unit/walls-bench.test.ts` and
`tests/unit/painter-blend.test.ts` count the code's `Math.*` calls, and keep at
most a wide time limit for work the count does not see.

## Pre-commit hook

`core.hooksPath` points at the tracked `.beads/hooks/` (set by the `prepare`
script on `pnpm install` when unset). `.beads/hooks/pre-commit` runs the beads
integration, then `scripts/pre-commit.sh`:

1. ESLint on the staged `*.{ts,tsx,js,jsx,mjs,cjs}` files (working-tree
   copies), and
2. `tsc --noEmit` for the whole project.

It is non-interactive (safe for agent commits), takes a few seconds, and
never runs e2e. Skip it once with `git commit --no-verify` or
`SKIP_PRE_COMMIT=1 git commit ...`. If `node_modules` is missing it prints a
note and lets the commit through.

## CI

Two workflows (user decision 2026-12-26):

- `.github/workflows/ci.yml`, on every push and pull request: `pnpm lint` and
  `pnpm typecheck` (website and phone app). No tests.
- `.github/workflows/nightly.yml`, every night at 00:07 Skopje time: every
  test, but only when `master` has a commit the last nightly run did not test.
  To run it at any other time, for any branch, use "Run workflow" on the
  Actions page or `gh workflow run nightly.yml --ref <branch>`. GitHub emails
  about a failed run, and switches schedules off after 60 days without
  activity in the repository.

The jobs of the nightly run:

- **changes**: compares `master` with the commit of the last nightly run; the
  other jobs are skipped when it is the same.
- **checks**: `pnpm install --frozen-lockfile`, `pnpm lint:web`,
  `pnpm typecheck:web`, `pnpm test`.
- **mobile**: the phone app's eslint, tsc and jest.
- **e2e-run**: the Playwright suite in nine parallel jobs, `e2e shard-1` to
  `e2e shard-8` (`--project=chromium --no-deps --shard=N/8`) and
  `e2e read-only-mode` (`--project=read-only`). Each job installs Chromium,
  runs `pnpm e2e:setup` (a fresh local backend with generated test secrets; no
  repository secrets), builds the app and runs its share.
- **e2e**, shown as "Playwright e2e (local Convex backend)": passes only when
  all nine did. Look at (or require) this one name.

**Why jobs and not workers.** The specs of one run share one backend, and some
change app-wide state (feature switches, the app owner), so a run keeps
`workers: 1`. Each job has its own backend.

**Read-only mode in CI.** `read-only-mode.spec.ts` is the teardown of
`chromium`, and with `--shard` alone every shard would run it. `--no-deps`
leaves it out of the shards and its own job runs it once.

**Shard count.** On 2026-12-24 one CI job took about 3 minutes to set up and
build and then 6 to 7 s per test. With about 63 tests a shard that is roughly
10 minutes, and 19 if every test took 15 s. To change the count, edit the
`matrix` entries (both numbers in `--shard=N/8`). To check that the jobs still
cover every test once, compare the totals of each entry's
`CI=1 pnpm test:e2e <args> --list` with `CI=1 pnpm test:e2e --list`. A new
Playwright project needs its own matrix entry. Each shard builds the app itself
(84 s): a shared build would make every shard wait for an extra job first.

**Limits, in CI only** (`playwright.config.ts`): failed tests are retried
twice; a run stops after 10 tests that failed all three tries (`maxFailures`);
a run ends itself after 22 minutes (`globalTimeout`), below the job's 30, so it
still writes its report; the build may take 10 minutes. The log names each test
as it finishes. A failed job uploads `playwright-report/` and `test-results/`
as `playwright-report-<job>`, for example `playwright-report-shard-3`.

The e2e jobs download the Convex local backend binary on the first run;
Playwright browsers and that binary are cached afterwards.
