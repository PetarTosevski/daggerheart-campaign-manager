# TASK-SW8: the shell while it loads, and Retry for a settings section

Status: Review. Plan: `.omc/plans/solid-website.yaml`, tracer SW8. Branch `sw8-shell-loading` from master 93d6da23.

## 1. Two app bars on a hard load: hidden streaming markup, the app is unchanged

The layout streams the shell inside a `<Suspense>` (PF4). The server's HTML for it arrives in React's own container,
`<div hidden id="S:0">`, and React moves it into place in batches, a few hundred ms later at most. When the client renders the shell
before that move, the client's copy is on screen while the server's copy still sits in the hidden container; React then
drops it. PF4 saw the same for the page inside the shell (`useHydrated` in `campaign-shell.tsx`).

Evidence (production e2e build, 1440x900, a MutationObserver on every DOM change plus a sample in every frame, recording
each bar's `checkVisibility()`, box and hidden ancestor):

| Build, CPU | Page | Loads | Two shells in the document | Two visible | Hidden copy lasted |
|---|---|---:|---:|---:|---|
| before, 1x | Combat Map | 20 | 13 | **0** | 18-216 ms |
| before, 1x | Dashboard | 20 | 9 | **0** | 22-284 ms |
| after, 1x | Combat Map | 20 | 15 | **0** | 41-157 ms |
| after, 1x | Dashboard | 20 | 11 | **0** | 30-405 ms |
| after, 4x slower | Combat Map | 10 | 1 | **0** | 67 ms |
| after, 4x slower | Dashboard | 10 | 0 | **0** | |

On the Dashboard the double is the art header; it never had an app bar. The Combat Map's layout shift was at most 0.002.

One Combat Map load (ms): 264 skeleton; 326 skeleton, plus the shell in `div#S:0[hidden]`; 615 the visible bar (45 px
high on screen), plus the hidden copy (0 px); 633 the visible bar alone. The skeleton is replaced by one bar, in one step.

So `config-shell.spec.ts` was wrong, not the app: `getByTestId` also matches hidden nodes. It and `app-bar.spec.ts` now
use the bar on screen (`filter({ visible: true })`) and check that the copy goes away. A new test loads the Combat Map
and the Dashboard five times each and fails when two shells are ever visible, or a copy exists outside a `div[hidden]`.

## 2. Try again in Campaign settings

`src/components/config/shell/panel.tsx`: a section that failed to load shows "This section could not load." with **Try
again**. React keeps a rejected `lazy` for good, so the button makes a new `next/dynamic` for that section, whose
`import()` asks for the chunk again. Focus moves to the section's nav item (the button goes away). A section that
loaded this way stays loaded. The button also remounts a section whose query threw.

## Tests

`tests/unit/config/s1-shell.test.tsx` (two failed requests, then a load), `tests/e2e/config-shell.spec.ts` (the shell
test above; a refused chunk in a browser, retried while refused, then loaded).

## Follow-ups (outside owns)

- `tests/e2e/config/helpers.ts`: `appBar` should be `page.getByTestId("app-bar").filter({ visible: true })`, so
  `config-table`, `owner-view` and `fear-hidden` cannot fall into the same window. `config-shell` can then drop its own.
- The Dashboard's content moves while it loads (layout shift about 0.08 to 0.2 per hard load in the probe), after the
  shell is up and with one shell on screen.
