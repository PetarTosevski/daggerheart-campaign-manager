# TASK-HB14: Effect editor, part 2: triggers, conditions, requirements, targets, choices, test run

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB14, bead dcm-jh6d.73. Branch `hb14-effect-editor-2` from
master (HB1-HB11, HBW, HBW2, LT1 merged).

## Goal

The GM can build a whole effect from nothing: when it triggers, who it targets, what it requires, which conditions it
gives and how they end, the player's choices and later upgrades, and can try it with sample dice before saving.

## Done

- **Pure model, `src/lib/homebrew/editor/`** (no React, no DOM; the phone reuses it in PH2):
  - `layout.ts` (new): `sectionsFor(keys)` lays a use (`CardUse`, `AdversaryFeatureUse`) out in sections: Name; When it
    can be used (activation and its trigger, spotlight, requirements, limit); Who it targets; What it costs and what
    the player picks (costs, number choices); The roll; What happens (steps, modifiers); a field no section names goes
    to "More", so a field added to the vocabulary later still shows. `NAMED_PARTS` / `namedPart(type)`: a heading and a
    plain help line for Trigger, Requirement, StateCheck, Gate, TargetSpec, NumberChoice, ChooseOption, ConditionRef,
    EndEvent, RollEnd, Escape, AreaSpec, Upgrade, UpgradePatch, UpgradeWhen, Limit, Cost, Mod (and the adversary
    trigger, requirement and option). `FIELD_HELP` / `fieldHelp(key, fallback)`: curated help for 36 common fields;
    `fieldsOf` (form.ts) now uses it before the JSDoc line. `isCompact(type)`: dice sit on one row.
  - `starters.ts` (new): `STARTERS` (attack, heal, buff, reaction, passive, each with a help line), `starterUse(id,
    draft)` (a fresh id: a second Attack is `attack-2`), `newEffect(head, starter?)` for a card (`{cardId}`) or a
    feature (`{featureId, source, owner}`).
  - `test-run.ts` (new): `testRun(kind, draft, {dice, useId})` validates the draft, then runs each use through the
    real runner (card, feature or adversary) on sample creatures with the GM's sample dice; each use comes back as
    `lines` (what the engine does, in words: "Rolls 13 (Hope 6, Fear 5): a success with Hope", "The target takes 9
    damage (major), marking 2 HP", "The target becomes restrained temporarily"), `manual` (prompts: manual steps,
    moves, picks, rolls the table makes; an adversary's summons, countdowns and spotlight) or `refusal` (the runner's
    reason in words). `planStepText(step)` covers every plan step kind. Never throws.
  - `sample-dice.ts` (new): `SAMPLE_DICE`, `parseDice(text)` (whole numbers 1-20, at most 40), `sampleRng(values)`; kept
    apart so the editor shows the dice field without loading the runners.
  - `state.ts`: duplicating a step gives the `choose` / `optional` steps inside the copy fresh ids too, and the copy's
    own `chosen` gates and `distinctFrom` follow them (HB11 open question 4). Duplicating a whole use is unchanged (pick
    ids are unique per use).
- **Web editor, `src/components/homebrew/effect-editor/`**:
  - `fields.tsx`: a use's form is drawn in the sections above (each a labelled region with a small heading; "Add a
    part" per section); a named part with no field help shows its own help line; dice (`DiceExpr`) render on one compact
    row: Count and Plus as a kind select with a fixed number beside it, Die as its select (labels unchanged: "Die",
    "Value"). Still one renderer per node shape: every trigger, requirement, gate, target, choice, option, condition,
    end, escape, area and upgrade has a form; "only when" conditions, requirements, endings, options and upgrades are
    lists with Add / Up / Down / Duplicate / Remove.
  - `index.tsx`: `EffectsPanel` gains optional `kind` (default `card`), `hide` (default `["cardId"]` for a card) and
    `newDraft(starter?)` (default a card's `{cardId, uses}`); existing callers are unchanged. "Add effects" has a "Start
    from" select (nothing, or a starting point, with its help); an open effect has "Add starting use" (not for
    adversaries: their uses are another shape). The test run sits under the forms (not in the read-only view).
  - `test-run.tsx` (new): `TestRunPanel { kind, draft, valid }`: the sample dice field (checked as typed), "Test run"
    (off while the draft is refused), per use the engine's lines, "Left to the GM and the table:" and a refusal; it says
    when the effect changed since the run. The runners load with a dynamic `import()` on the first press.

## API for later tracers

```ts
// src/lib/homebrew/editor (pure), new in HB14
sectionsFor(keys); hasSections(typeName); NAMED_PARTS; namedPart(typeName); FIELD_HELP; fieldHelp(key, fallback); isCompact(typeName);   // layout.ts
STARTERS; STARTER_IDS; starterUse(id, draft?); newEffect(head, starter?); type FeatureHead;                                             // starters.ts
testRun(kind, draft, { dice?, useId? }): { ok: true; uses: TestRunUse[] } | { ok: false; reason }; planStepText(step);                  // test-run.ts (load lazily)
SAMPLE_DICE; parseDice(text); sampleRng(values);                                                                                       // sample-dice.ts
// web (signatures extended, not changed)
<EffectsPanel text cardId readOnly busy onSave kind? hide? newDraft? />
<TestRunPanel kind draft valid />   // effect-editor/test-run.tsx
```

HB12 (features): `<EffectsPanel kind="feature" hide={["featureId", "source", "owner", "card"]} newDraft={(s) =>
newEffect({ featureId, source, owner }, s)} … />` (the unit test does exactly this). HB16 (adversaries): `kind="adversary"`
with its own `newDraft`; starting points are hidden there, the test run runs the adversary runner.

## Out-of-owns changes needed

None.

## Checks

- `pnpm typecheck:web`: pass. `pnpm lint`: 0 errors (55 warnings, all already in apps/mobile).
- vitest (`--maxWorkers=2`): `tests/unit/homebrew/editor-model-hb14.test.ts` (15: all 277 SRD features open with no form
  gap, validate and save back byte-equal; every named part has a form and a starting value; a feature built from nothing
  with a trigger, a requirement with a state check, targets, a number choice, a choose step, a gated condition with an
  ending and an escape, an area and an upgrade validates; conditions reorder and remove; the five starting points
  validate, dry-run and test-run as cards and features; the test run's words, manual parts and refusals; every SRD card
  and feature test-runs without an engine error; duplicated nested picks), `tests/unit/homebrew/effect-editor-hb14.test.tsx`
  (6), HB11's `editor-model.test.ts` (11) and `effect-editor.test.tsx` (9) unchanged and passing.
- e2e: `tests/e2e/homebrew-effect-advanced.spec.ts` (768x1024 touch: starting point, trigger, conditions, test run,
  save; axe, fits the viewport, 44 px targets) and HB11's `homebrew-effect-editor.spec.ts`: pass (ports 3181 / 3474,
  managed servers). The first run found the Up / Down buttons 43 px wide; they now have a 44 px minimum width.
- `scripts/perf/bundle.mjs`: `/campaigns/[campaignId]/homebrew` initial JS 1,037 KB raw / 397 KB gzip (unchanged from
  HB11), async 933 KB (HB11: 543; the runners behind "Test run" load only on the press). Other routes unchanged:
  `/campaigns/[campaignId]` 1,175, `party/[characterId]` 1,934, `adversaries` 1,058; no editor module on them.

## Open questions

1. **Sample creatures are fixed.** The GM sets the dice only; the character (level 5, Hope 4, Proficiency 2, Spellcast
   2), the target (Difficulty 12, 6 HP) and the ally mirror HB2's dry run. Choosing a party member as the sample, or the
   target's numbers, is not in the plan; picks are automatic (number choices at their minimum, each choose step's first
   option, every optional step taken).
2. **Test run is per effect, not per use.** Every use runs once (a `useId` option exists in the model); reactions and
   riders run without a trigger context, so a use that needs the trigger's damage or source may refuse or show less.
3. **Starting points are card uses.** For an adversary the five starters do not apply (another use shape) and are
   hidden; HB16 may add adversary starters (an attack with a Fear cost, a reaction) to `starters.ts`.
4. **Help wording** is curated for 36 common fields and 21 named parts; any other field keeps its JSDoc's first
   sentence (HB11). The words are mine, not the book's.
5. **Compact rows** cover dice only. Other per-kind layouts (a damage step as "Deal [dice] [type] to [who]") would need
   one form per step kind, which HB11 ruled out; sections and compact dice were the narrow reading.
6. **Read-only view** has no test run (HB11's read-only test expects no buttons); a co-GM with view rights could be
   given one later.
