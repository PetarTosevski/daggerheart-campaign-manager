# TASK-HB17: Features that run on built-in code

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB17, bead dcm-jh6d.73. Branch `hb17-built-ins` from master
(HB1-HB15, HBW, HBW2, LT1 merged).

## Goal

When the GM gives one of the 13 built-in features its own steps, the built-in behaviour switches off for that campaign
and the new steps run instead; a text-only edit keeps the built-in behaviour (user decision Q4 a).

## Done

- **The rule** (`src/lib/domain/class-features/built-in-off.ts`): `builtInOff(overlay, featureId)` is true when the
  campaign has a live (not archived) replacing copy of the feature whose `uses` differ from the book's (compared as
  key-sorted JSON, so key order does not count). A text-only copy, a beside copy, an archived copy, a copy without
  effects text that reads, or one whose steps were set back to the book's leaves the built-in part on, so "going back to
  the original" (archive, beside, or the book's steps) switches it on again at once. `builtInKeyOff(overlay, key)` maps
  the D5 keys that start a built-in's state (`BUILT_IN_KEYS`). `hasOwnSteps(featureId, effects)` is the editor's check.
  The SRD side is memoized per feature id (SRD only); the row side per row object (a WeakMap, dies with the overlay).
- **The list** (`src/lib/domain/class-features/built-in.ts`): `BUILT_IN_FEATURES`, `BUILT_IN_KEYS`, `isBuiltInCopy`
  and the three session-feature ids, with no SRD import (the Homebrew page's first load reads it).
  `src/components/homebrew/features/built-in.ts` re-exports it (convex/homebrewFeatures.ts and the editor import it there).
- **What switches off** (only what STARTS something; everything already on a sheet ends as before):

  | feature | off with its own steps | stays (normal end) |
  |---|---|---|
  | Rally | D5 `rally` (classFeatures.use) | held Rally Dice: dice-box option, `rallyDieStress`, session-end expiry |
  | Strange Patterns | D5 `strangePatterns`, `strangePatternsBenefit`; the `strangePatterns` prompt after a roll | the chosen number |
  | Evolution | D5 `evolution` | the Evolution effect (ends with Beastform) |
  | Beastform | D5 `beastform` | the Beastform effect (Drop out / End) |
  | Channel Raw Power | D5 `channelRawPower`; its damage option | the effect (until the scene ends) |
  | Unstoppable | D5 `unstoppable`; its auto damage option | the die: `unstoppableHit`, `endUnstoppable`, `onSessionEnd` |
  | Rogue's Dodge | D5 `roguesDodge` | the +2 Evasion effect (`onRest`, Got hit) |
  | Hex | D5 `hex` | Hexes: `clearHexes`, `onRest`, `onSessionEnd` |
  | Lunar Phases | moon die at session start; Waxing option; Full / Waning numbers; New negation; the sheet's bump | a placed die ends at session end |
  | Marked for Death | D5 `markedForDeath`; its damage option | the effect (until rest); Get In & Get Out unaffected |
  | Combo Strikes | D5 `comboStrike` | - |
  | Luckbringer | the party Hope at session start | - |
  | Know the Tide | a token placed by a roll with Fear (see Out-of-owns 2) | held tokens: spend, session-end clear |

- **Hooks** (`class-features/hooks.ts`): `rollOptions` drops a class module's option, and `afterDualityRoll` a prompt,
  whose key belongs to a built-in that is off in `scope.overlay`. The server's rolls already pass
  `featureScope(campaign, overlay)` (HB10), so a damage roll adds no old Unstoppable value and an action roll sends no old
  Strange Patterns prompt.
- **Session features**: `holdsLunarPhases(sheet, scope)` is false when Lunar Phases is off (so no moon die is rolled, and
  `lunarBonuses`, the Waxing option, `canNegateMinor` and the bump answer nothing for callers that pass the overlay in their scope); `holdsTide(sheet, scope?)` and
  `placeTideToken(…, scope?)` place no token when Know the Tide is off (`spendTideTokens` keeps spending held ones);
  `sessionStartFeatures` skips `applyLuckbringer` when Luckbringer is off.
- **Convex**: `sessions.start` passes `featureScope(campaign, await contentOf(ctx, campaign))` to
  `sessionStartFeatures`; `sessionFeatures.bumpMoonDie` passes the overlay; `classFeatures.use` refuses a key of an off
  built-in with CLASS_FEATURE_RULE ("… has this campaign's own steps: use it from the feature drawer."). With no homebrew,
  `contentOf` reads nothing (counts on the campaign row).
- **The new steps run** where the engine runs feature entries (HB9: `pickFeature` reads the copy under the original id,
  so the drawer, its riders and auto uses run them).
- **Editor** (`src/components/homebrew/features/effects.tsx`, `index.tsx`): the steps of a built-in copy are editable;
  the panel says, for the steps shown (before they are saved), whether the built-in code runs or is switched off
  (`builtInLine`), and for a beside copy that its steps run for the characters it is given.
- `convex/rests.ts`: unchanged. The rest hooks of the 13 (`onRest`: Rogue's Dodge, Hexes) only end what the built-in
  version left, which must reach its normal end.

## Checks

- `pnpm typecheck`, `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): `tests/unit/homebrew/built-in.test.ts` (13), `tests/convex/homebrew-built-in.test.ts` (5:
  Rally refuses / runs / runs again after archive, the held die is still spent; session start without Luckbringer Hope,
  moon die or Rally Die and with them for text-only copies; the bump refuses and the placed die ends at session end; a
  damage roll adds no old Unstoppable value; no old Strange Patterns prompt; no homebrew: unchanged), and the related
  `tests/unit/homebrew/**`, class-features-core / -hf (unit and convex), class-features, session-features (unit, convex,
  sheet, boundary), lane-e8-session-features-rests, rolls-session-features, sessions, homebrew-features,
  homebrew-feature-uses, homebrew-rolls, derived: pass.
- With the out-of-owns patches below applied, `tests/convex/homebrew-features.test.ts` and the Tide test in the patch
  pass too.

## Out-of-owns changes needed

At the merge the orchestrator applied 1 and 2 (the Tide test is `tests/convex/homebrew-built-in-tide.test.ts`); of 3, the
website dice box came with HB18. Still open: the website features panel and Lunar section, and the phone.

1. **Let the GM save a built-in copy's steps** (`convex/homebrewFeatures.ts`, HB12b owns it): drop
   `assertStepsEditable` and its call in `update`, and the `isBuiltInCopy` shortcut in `restoreVersion`; update the
   built-in case of `tests/convex/homebrew-features.test.ts` (a steps write now saves). Patch:
   `HB17-homebrewFeatures.diff` (handed to the orchestrator). Without it the editor's Save effects is refused with INVALID.
2. **Know the Tide tokens** (`convex/rolls.ts` Tag Team, `convex/lib/rolls.ts:779, 901`,
   `convex/lib/combatActions.ts:2595, 2688, 2706`): pass the roll's scope to `placeTideToken(…, scope)` (one argument
   each; the Tag Team reads `featureScope(lead.campaign, await contentOf(ctx, lead.campaign))` once). Patch:
   `HB17-tide.diff` with its convex test `HB17-tide-test.ts.txt` (handed to the orchestrator; add the test to `tests/convex/homebrew-built-in.test.ts` once the patch lands).
3. **Client scopes** (no double effect on the server either way, but a stale offer):
   - `src/components/party/dice/dice-box.tsx:190` (HB18): `const scope: FeatureScope = { hopeAndFear, ikonis:
     motherboard !== null, overlay: useHomebrewOverlay() };` so the box does not offer Channel Raw Power or Marked for
     Death when they are off (the server refuses a picked option that is not available: DICE_RULE). Same for the phone
     (`apps/mobile/src/features/sheet/dice/dice-box.tsx:109`, HB19).
   - `src/components/party/features/panel.tsx` (D5 features panel) and the phone's `class-features.tsx`: hide
     `hopeFeature` / `classActions` entries for which `builtInKeyOff(overlay, f.key)` (they refuse with
     CLASS_FEATURE_RULE); `src/components/party/lunar/section.tsx` and `damage-calculator.tsx` pass the overlay in their
     scope for `holdsLunarPhases` / `currentPhase`.

## Open questions

1. **"New steps" = the `uses` differ from the book's** (narrowest reading of "giving one new steps"). A change to the
   `upgrades` only, or to the name and text, keeps the built-in code. A copy whose effects text does not read keeps it
   too (it runs nothing new).
2. **Only a live replacing copy switches it off.** A beside copy has its own id: the built-in code keeps running for
   the original's holders, and the copy's steps run as data for the characters it is given (HB12 Open question 1).
3. **Held state ends normally, but its numbers stop**: an Unstoppable Die, a Channel Raw Power effect or a moon die
   already on a sheet stays until its end (session end, scene end, End Unstoppable), but the old dice-box options and
   Lunar numbers that read it are off at once (no double effect with the new steps).
4. **A `delegate` step the GM keeps** in the new steps still runs its D5 feature through the feature runner (the
   delegator is not switched off: the GM chose it).
5. **Session-start steps**: the engine has no runner for `timing: sessionStart` uses, so a Luckbringer copy with its own
   sessionStart steps gives nothing automatically at session start (the built-in Hope is off). Running feature uses at
   session start would be a new engine path (sessions.ts + the feature runner), not taken here.
