# TASK-SW2: Packages with published security advisories

Status: Review. Plan: `.omc/plans/solid-website.yaml`, tracer SW2. Measured 2026-12-25.

`pnpm audit`, critical / high / moderate / low:

| | Before | After |
| --- | --- | --- |
| `--prod` | 1 / 15 / 21 / 3 | 0 / 2 / 11 / 0 |
| all | 2 / 30 / 47 / 9 | 0 / 3 / 11 / 0 |

What `--prod` still lists is only reached through `apps/mobile`.

## Direct upgrades

| Package | Before | After | Fixes |
| --- | --- | --- | --- |
| convex (website and phone) | 1.46.0 | 1.51.1 | Two bugs in the CLI's local deployments (GHSA-qw8j-4xj7-6f28, GHSA-9mw5-7p28-rvv4) |
| convex-helpers | 0.1.126 | 0.1.140 | Stream/paginator cursors (GHSA-g5c8-w9fp-h5vm), row-level security default deny (GHSA-wpxp-gqx6-4p5w); we use neither helper |
| zod | 4.4.3 | 4.6.7 | Memory use on oversized arrays (GHSA-mrhx-c7xc-m3w5) |
| vitest, @vitest/coverage-v8 | 4.1.10 | 4.1.12 | Vitest mocker (tests only) |
| shadcn | 4.13.1 | 4.24.1 | Drops express, body-parser, @hono/node-server and zod 3 from the tree |

`@convex-dev/auth` stays 0.0.100 (user decision 2026-12-24). `tests/unit/dependency-versions.test.ts` holds that pin
and the shared convex version.

convex stops at 1.51.1, not 1.52.0: from 1.51.2 `npx convex dev` writes a section into `AGENTS.md` and `CLAUDE.md`
unless a `convex.json` turns it off. To go further, first add `convex.json` with `{ "aiFiles": { "enabled": false } }`.

`shadcn` stays a dev dependency: `src/app/globals.css` imports `shadcn/tailwind.css` at build time. Nothing imports its
code. Copying that one file into `src/` would let the package go.

## Overrides (`pnpm-workspace.yaml`)

| Package | Before | After |
| --- | --- | --- |
| hono (optional peer of convex-helpers; no longer installed) | 4.13.13 | 4.13.27 if it returns |
| ws | 8.21.0, 7.5.13 | 8.23.3, 7.5.15 |
| vite | 8.1.5 | 8.1.7 |
| undici | 7.28.0 | 7.30.5 |
| cross-spawn | 7.0.6 | 7.1.2 |
| brace-expansion | 1.1.16, 5.0.7 | 1.1.22, 5.1.4 |
| js-yaml | 4.3.0 | 4.3.3 |
| parse5 | 8.0.1 | 8.1.1 |
| postcss | 8.5.19 | 8.5.35 |
| postcss-selector-parser | 7.1.6 | 7.1.8 |
| semver | 6.3.1, 7.8.5 | 6.3.2, 7.8.6 |
| systeminformation | 5.33.15 | 5.33.29 |
| terser | 5.51.2 | 5.51.4 |
| fast-uri | 3.1.8 | 3.1.9 |
| node-forge | 1.4.3 | 1.4.5 |

The lockfile was resolved with a minimum package age of 7 days.

## What stays

Each fix exists only in a newer major version than the one the parent package asks for.

| Package | Fixed in | Where it runs |
| --- | --- | --- |
| domutils 3.2.2 (2 high), css-what 6.2.2 | 4.1.0, 8.1.0 | Phone: react-native-svg's css-select |
| parse5 7.3.0 (1 high) | 8.1.1 | Phone tests only (jest-expo's jsdom) |
| glob 10.5.0, 13.0.6 | 14.0.6 | Phone: Expo's build tools and test coverage |
| minimatch 9.0.9, 10.2.5 | 11.0.8 | Lint (eslint-config-next) and Expo's build tools |

## Behaviour to know about

- convex 1.47 and later: a deploy that adds or changes an index on a table with 100,000 or more documents stops and asks
  for confirmation; on Vercel, with no terminal, it fails. Stage the index, or pass `--skip-large-indexes-check`.
- convex 1.48 and later: `env list` prints names only when an agent runs it. `scripts/convex-e2e.mjs` always counts as
  one, so re-running `pnpm e2e:setup` no longer sees the existing keys and makes new ones. Fix in
  `scripts/e2e-setup.mjs`: `convex(["env", "list", "--include-values"])`.
- convex 1.49 and later needs Node.js 22 or newer (CI uses 24).
