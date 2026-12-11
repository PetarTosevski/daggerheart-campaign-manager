# TASK RD2: Start buttons for adversary stat-block countdowns (dcm-bxp.78)

Plan `.omc/plans/ready-batch-1211.yaml`, wave 1. Follows the user's answers of 2026-10-30 (bead notes): core rule
(CB p.162); Start on the countdown prompt in the encounter tracker AND on the instance stat block; armed only when it
ticks on action rolls; Private like environments; the countdown stores its starting instance and, when that instance
is defeated or removed, the GM gets "End this countdown?" (Keep / End), never auto-removed; per-PC countdowns are
named `<Adversary>: <Feature> - <PC>`. Lane E7 had built the server mutation `adversaryActions.startCountdown`
(label parse, Private, armed rule, per-PC name); this tracer adds the link, the ask and the UI. Also closes the work
listed in dcm-pgfr.

## What changed

- **Schema (widen only, rule 7).** `countdowns` gains two optional fields (`convex/tables/countdowns.ts`):
  `sourceInstanceId: v.id("encounterAdversaries")` (the starting instance) and `sourceDefeated: boolean` (that
  instance was already defeated at the start). No migration: absent = not linked.
- **`adversaryActions.startCountdown`** writes `sourceInstanceId` (and `sourceDefeated` when the instance is already
  defeated: Lingering Haunt, Midnight Heart start on defeat).
- **New `adversaryActions.instanceCountdownAsks`** (gmQuery): the dashboard countdowns (active or paused) whose
  instance is gone (`removed`) or now defeated (`defeated`, unless it was defeated at the start). Reads the dashboard
  list through `by_campaign_owner` as `countdowns.listByCampaign` does (a campaign has few).
- **New `adversaryActions.answerInstanceCountdown`** (keyedGmMutation `{ countdownId, end }`): End cancels the
  countdown (status `cancelled` + a history row, as the dashboard's Cancel); Keep leaves it. Either clears the link,
  so it asks no more. NOT_FOUND outside the campaign or for a frame-owned row; INVALID when it has no link.
- **UI** (`src/components/adversaries/tracker/countdowns.tsx`): `CountdownStart` (one "Start <label>" per countdown
  label with a start; "Countdown" with no value, e.g. the Mountain Troll's, has none), with a "For" PC pick on a
  per-PC countdown (required; the hit target / the panel's first target picked first). `InstanceCountdownAsks` and
  `useAnswerInstanceCountdown` (optimistic: the ask drops at once).
  - Encounter tab stat block (`actions/panel.tsx`): each feature that names a countdown has its Start buttons, also on
    a defeated instance.
  - Encounter tab result (`actions/result.tsx`): a countdown prompt that starts one (`Countdown X: start ...`) has its
    Start buttons; `ActionResult` now carries the used `feature`.
  - Encounter tab (`index.tsx`): "End this countdown?" with Keep / End under the reaction windows.
  - Combat Map queue (`hud/queue/*`): a new `countdownAsk` card (End / Keep), after the stored requests; a stored
    countdown prompt (`gmPrompt`, `prompt: "countdown"`, a start) carries a Start button (the queue knows only the
    feature's name: one "Start countdown" for its first label, PC optional).

## Tests

- `tests/convex/adversary-countdowns.test.ts` (8): Loop 1d6, Decreasing 8, per-PC name + unarmed + 1d6+1, INVALID
  feature, defeat -> ask -> End cancels, removal -> ask -> Keep, started on a defeated instance asks only on removal,
  INVALID answer without a link / player FORBIDDEN.
- `tests/unit/adversary-countdown-start.test.tsx` (9): label and per-PC helpers, Start with the PC, disabled without
  one, no PC pick for a plain one, name-only Start, the asks' Keep / End, the queue card order.
- Authz matrix: `instanceCountdownAsks`, `answerInstanceCountdown` in `tests/convex/authz/adversary-actions.entries.ts`.
- Ran (`--maxWorkers=2`): the two new files, `authz-matrix`, `countdowns-modes`, `adversary-panel`, `hud/queue*`,
  `hud/blocked-gm`, `hud/ally-picks`, `combat-actions-ui`, `adversary-tracker*`. `pnpm lint`, `pnpm typecheck` clean.

## Open questions

Each took the narrowest reading; the user can change it.

1. **Which countdowns are per-PC.** No data marks it. A sentence naming a countdown "for that/the/each PC|target"
   counts (`perPcCountdown`; today only the Empress's Accursed Caress). Others start without a PC. Where only the
   feature's name is known (the Combat Map queue card) the PC pick is offered as optional.
2. **Start on a countdown started on defeat.** A countdown started on an already defeated instance asks only when the
   instance is removed (`sourceDefeated`), not right away.
3. **What counts as a countdown prompt "to start".** A result / queue countdown prompt whose text has `: start` (the
   step's `op`); tick and "all end" prompts get no Start.
4. **Which countdowns ask.** Only active or paused ones; a completed (non-repeating, reached 0) or cancelled one does
   not. End = cancel (kept in history, gone from the dashboard), as the dashboard's Cancel.
5. **Combat Map HUD stat block.** Its result view (`hud/statblock/panel.tsx`, not in this tracer's owns) shows no
   Start buttons; the HUD gets Start through the queue's countdown prompt card. A follow-up could pass `countdowns`
   to `ActionResultView` there.
6. **Queue card order / toasts.** The asks have no time, so they come after the stored requests and do not hold up
   the queue's loading; an ask already open when the map opens can toast once when its read arrives after the others.
