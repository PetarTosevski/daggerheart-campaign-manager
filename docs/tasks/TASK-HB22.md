# TASK-HB22: Session-start effects run by themselves, with a House rules switch

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB22, bead dcm-jh6d.73.4. Branch `hb22-session-start` from
`hb-integration` (HB12b, HB16, HB19, HB20 merged).

## Goal

When the GM starts a session, every active character's held features, loadout cards and items with a use that triggers at the
start of a session run by themselves, in the start's own undo group, with a line each in the session log. A House rules row,
on by default, turns that off and leaves the GM a note per effect (user 2026-12-24: "if we can automate anything lets
automate it & add a switch in the config where it can be turned off. For inclusion yes only active characters").

## Done

- **Which uses, and which wait** (`src/lib/domain/session-features/start-uses.ts`, pure, no SRD list): `startsSession`,
  `sessionStartUses(effect)`, `startPlan(use, self, allies)`. A use with nothing left to decide runs, with the picks made: all
  of the party, the one possible character, the only option, the only number. It waits for:

  | reason | examples |
  |---|---|
  | a cost | `costs`, a `pay` step, an optional part with a cost |
  | a choice | a number, an option of several, an optional part, something to divide, a pick another player makes |
  | several targets | one ally of two or more, "up to N" |
  | a reaction | Use / Pass is the player's |
  | a roll of its own | an action roll (Experiences, help), a reaction roll |
  | damage | Armor Slots are the player's |
  | the table | a situation the player confirms, enemies, a map area, a move, a change to another roll |

- **The run** (`convex/lib/sessionStartUses.ts`, `runSessionStartUses`): the engine of the drawer and the hand (`cardActor`,
  `run` / `runFeature`, `actorSheetAfter`, `writeSheetChanges`: limits, upgrades, D5 steps, Unshakable, gold, Fear). Dice are
  the server's and in the log ("rolled d4: 3"). It reads and writes no table: `sessions.start` reads the homebrew once
  (`contentOf`), saves each sheet once and adds the Fear to the campaign row.
- **Order** (`convex/sessions.ts`): class hooks, built-in session features, `fearAtStart`, then these uses one after another
  on the sheets so far. `fearAtStart` moved before them, so Fear an effect gives is not reset with the pool.
- **Never twice**:
  - Luckbringer's book use only names the built-in code. The built-in runs for the book's version and a text-only copy, and
    this code skips it there. With steps of its own (HB17: built-in off) a kept `delegate: luckbringer` step gives that Hope
    here, once per holder.
  - A replaced feature (`homebrewReplaces`) is not in `ownedHere`. A retry returns the stored result (`ctx.once`); a start
    while live returns before any of this; a start that ends the running session runs the End first, then these once.
- **Nothing blocks the start**: an unreadable effect text that names the trigger, a malformed step, an unmet condition, a
  spent limit or a result past a sheet's limits changes nothing and is named ("did not run: ..."). At most 300 sheet writes per
  start (`MAX_START_WRITES`); the rest is named, not run.
- **Log**: one automatic session log line per effect, after the stamp; the GM's start report shows the same lines.
- **Hidden information**: the feature drawer and the hand of a character are closed to other players while hands are not shared
  (`handSharedWithPlayers`). For such a character the shared log says only "Ash: a session-start effect ran"; a GM-only feed row
  and the GM's report name it.
- **The switch**: rule `sessionStartEffects` (`appRule`, Hope & Fear area, "App rule" / Manual). Unset = on, so no migration.
  Manual changes no sheet, skips Luckbringer's built-in Hope (`sessionStartFeatures(..., { luckbringer: false })`) and posts one
  GM-only `rule` note per effect with its words. Prayer Dice, Rally Dice and the moon die are not covered.
- **Undo group**: at most 50 rows can be undone; GM rows past that stand alone, so the start can always be undone.
- **Editor** (`src/components/homebrew/features/effects.tsx`): the effects panel lists the saved effect's session-start uses and
  says whether each runs by itself or waits, and why.

## Checks

- eslint on the changed files: 0 errors, 0 warnings.
- vitest (`--maxWorkers=2`): 94 files, 1,046 tests pass: `tests/convex/homebrew-session-start.test.ts` (11, new),
  `tests/unit/homebrew/session-start*.test.ts` (6, new), the other homebrew, rules and config unit tests, and the sessions, session
  features, journal, Fear, House rules, one-active, co-GM and schema-guard tests, unchanged.
- Measured (convex-test on the throttled laptop): 30 effects that each reach a party of six took 150 to 500 ms.
- Not run here (GitHub Actions): `pnpm typecheck`, `pnpm lint`, the full suites, the build, Playwright.

## Out-of-owns changes needed

1. **A Use button for a use that waits.** The server accepts it today (convex tests for a feature and a card), but the
   drawer and the hand offer only `action` (and `reaction`) uses, on the website and the phone. This server-side patch makes both
   offer it, with no client change. Tried here with a temporary test (a waiting use reads `action`, one that runs stays
   `auto`), then taken out again:

```diff
diff --git a/convex/lib/cardHandView.ts b/convex/lib/cardHandView.ts
index 95ea188e64..d6de59f862 100644
--- a/convex/lib/cardHandView.ts
+++ b/convex/lib/cardHandView.ts
@@ -9,6 +9,7 @@ import { cardAvailability, featureUseKey, keyAvailability, RESET_LABEL } from ".
 import type { CardUse, TargetSpec } from "../../src/lib/domain/card-effects/types";
 import { owned } from "../../src/lib/domain/feature-effects/owned";
 import { featureAvailability } from "../../src/lib/domain/feature-effects/run";
+import { offeredActivation } from "../../src/lib/domain/session-features/start-uses";
 import type { CardUsage } from "../../src/lib/domain/card-effects/types";
 import { cardUsage } from "../../src/lib/srd/card-effects/index";
 import { NO_HOMEBREW, type HomebrewOverlay } from "../../src/lib/homebrew/overlay";
@@ -79,7 +80,8 @@ export function handCard(sheet: CharacterSheet, cardId: string, place: "loadout"
     return {
       useId: u.id,
       name: u.name,
-      activation: u.activation.kind,
+      // HB22: a session-start use that waits for its player can be played.
+      activation: offeredActivation(u),
       ready: a.state === "ready",
       resetLabel: a.state === "exhausted" ? a.label : null,
       usesLeft: a.state === "ready" && a.usesLeft !== undefined ? a.usesLeft : null,
diff --git a/convex/lib/featureDrawer.ts b/convex/lib/featureDrawer.ts
index 78eef60cc6..c7d7b4efd9 100644
--- a/convex/lib/featureDrawer.ts
+++ b/convex/lib/featureDrawer.ts
@@ -22,6 +22,7 @@ import { CLASS_STATE_LABELS } from "../../src/lib/domain/class-features/index";
 import { featureKey } from "../../src/lib/domain/feature-effects/ids";
 import { holdingsFor } from "../../src/lib/domain/feature-effects/owned";
 import { asCardEffect, featureAvailability } from "../../src/lib/domain/feature-effects/run";
+import { offeredActivation } from "../../src/lib/domain/session-features/start-uses";
 import { activeUpgrades, applyUpgrades } from "../../src/lib/domain/feature-effects/upgrades";
 import { featureEffectIn } from "../../src/lib/domain/feature-effects/passives";
 import { NO_HOMEBREW, type HomebrewOverlay } from "../../src/lib/homebrew/overlay";
@@ -190,7 +191,8 @@ export function drawerOf(
       return {
         useId: u.id,
         name: u.name,
-        activation: u.activation.kind,
+        // HB22: a session-start use that waits for its player gets a Use button.
+        activation: offeredActivation(u),
         ready: a.state === "ready" && !blocked,
         resetLabel: blocked ? holding.back : a.state === "exhausted" ? a.label : null,
         usesLeft: a.state === "ready" && a.usesLeft !== undefined ? a.usesLeft : null,
```

2. **Luckbringer's step in a use that waits.** A copy whose use keeps `delegate: luckbringer` beside a choice or cost waits as a
   whole, and then the feature runner refuses the step ("No automated feature"). Tried with 1:

```diff
diff --git a/src/lib/domain/feature-effects/delegate.ts b/src/lib/domain/feature-effects/delegate.ts
index 2b68bf7bb0..ed6170c88b 100644
--- a/src/lib/domain/feature-effects/delegate.ts
+++ b/src/lib/domain/feature-effects/delegate.ts
@@ -20,6 +20,7 @@ import { RESET_LABEL } from "../card-effects/availability";
 import type { DelegateAnswer, DelegateHandler, DelegateRequest, DelegateSnapshot, HeldDieState } from "../card-effects/run";
 import { LUNAR_BUMP_KEY, phaseOf, raiseMoonDie } from "../session-features/lunar";
 import { spendTideTokens } from "../session-features/tide";
+import { applyResourceDelta } from "../characters/index";
 import type { CardUse, DieSides, Step } from "../card-effects/types";
 import type { RollRecord } from "../duality";
 import { findFeature } from "../class-features/hooks";
@@ -154,6 +155,14 @@ export function createDelegator(input: DelegatorInput): Delegator {
   const rolls: RollRecord[] = [];
 
   const handler: DelegateHandler = ({ feature, params, actor, roll: ownRoll, hit }): DelegateAnswer => {
+    // HB22 (Luckbringer, CB p.64: "everyone in your party gains a Hope"): a copy's use that keeps this step and waits for
+    // its player at the session start gives the Hope when the player uses it.
+    if (feature === "luckbringer") {
+      others = others.map((o) => ({ ...o, sheet: applyResourceDelta(o.sheet, "hope", 1) }));
+      for (const o of others) changed.add(o.characterId);
+      const next = applyResourceDelta({ ...sheet, hope: actor.hope }, "hope", 1);
+      return { ok: true, actor: { ...actor, hope: next.hope }, summary: "everyone in the party gains a Hope" };
+    }
     // Plan lanes E8 (dcm-78x, dcm-lk8): a session feature's key routes to its session-features rule.
     const session = SESSION_DELEGATES[feature];
     if (session) {
```

3. **`docs/data-model.md`**, `campaigns` row, `ruleModes?`: add `sessionStartEffects` (`book` / `manual`, HB22, widened).
4. **`docs/game-interpretation.md`** (HB21 owns it): a "Session-start effects" section with the table above and the open
   questions as answered.

## Known limits

- A waiting use of a feature or card that counts as out of combat (a narrative feature's copy, a card made from scratch) can't be
  used from the drawer or hand at all (FEATURE_NOT_COMBAT, CARD_NOT_COMBAT, as before HB22): the table applies it by hand.
- Prayer Dice is not one of the 13 built-in features (HB17), so a copy with session-start steps of its own rolls the dice
  and runs its steps.
- The card and item editors do not show the "runs by itself / waits" note (their panels are not in this tracer).
- `sessions.ts` now loads the feature runner, so the first call of `sessions.current` on a cold server loads more code.

## Open questions

1. **Ranges.** "An ally within Close range" can't be measured at the start of a session. Taken: the party counts as together.
2. **A waiting use has no limit of its own.** Once offered (patch 1) it can be used whenever, as often as its own limit allows.
   Should it count once per session by itself?
3. **A pick with one possible answer** runs by itself also for "up to" and "you can choose" wording. With patch 1 the button still
   shows in such a small party.
4. **Requirements** are read at the start ("while you have 0 Hope"), after the class hooks and built-in features; an unmet one is
   named in the log.
5. **Manual and waiting uses**: Manual posts a note for these too, since the GM then runs everything by hand.
