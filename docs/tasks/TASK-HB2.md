# TASK-HB2: Effect descriptor, validator, limits, dry run

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB2, bead dcm-jh6d.73. Branch `hb2-effect-validator` from master.

## Goal

Any effect text is accepted or refused with a path and a plain message by a validator generated from the vocabulary's
own types: every SRD card, feature and adversary effect passes a JSON round trip, and broken or abusive ones are refused.

## Done

- **`scripts/srd/gen-effect-schema.mjs`** reads `src/lib/domain/{card,feature,adversary}-effects/types.ts` with the
  TypeScript compiler and writes `src/lib/homebrew/effect-schema/descriptor.ts`: 80 named types (every type the three
  entry types reach), each a plain JSON node (`DescriptorNode`, `effect-schema/types.ts`). A union alias keeps its
  members as written (a member naming another alias stays a ref) with the JSDoc above each member; objects list their
  fields with `optional` and the field's JSDoc (the editor's labels and help). `--check` exits 1 when the file is stale.
- **Roots** (`EFFECT_DESCRIPTOR.roots`): `card` = `CardEffect`, `feature` = `FeatureEffect`, `adversary` =
  `AdversaryFeatureEffect[]` (one adversary's features, as `adversaryEffects(id)` returns them and one homebrew
  adversary row stores them).
- **`effect-schema/schema.ts`**: the zod schema built from the descriptor on the first `effectSchema(kind)` call
  (dcm-uh6r; `schemasBuilt()` for the test). Objects are strict. A union picks its member by the value's shape and an
  object's `kind`, so an unknown kind is refused at `<path>.kind` with the allowed kinds, and a wrong field is named
  instead of "no member matched". Messages: "Missing field.", "Unknown field.", "Must be text.", "Must be one of: …".
- **`effect-schema/limits.ts`** (`EFFECT_LIMITS`): 24 KB per text, depth 32 (checked before the shape), 20 uses per
  entry / adversary feature, 20 features per adversary, 200 steps per text, 20 fixed dice per expression, whole numbers
  within ±100, 500 characters per text. Largest SRD values in the comments (Archmage 19,681 bytes, depth 26, 13 uses,
  9 features, 95 steps, 12 dice, -5..38, 222 characters).
- **`effect-schema/refs.ts`**: unique use ids (per entry / adversary feature); unique pick ids per use (`choices`,
  `choose` and `optional` share the runner's namespace); unique option ids per `choose`; unique feature names and one
  `adversaryId` per adversary list. References that must exist in the entry: a `chosen` number's `choices` id; a
  `chosen` gate's `choose` step and option (an upgrade's `extraOptions` count); `distinctFrom`; `exhaust.useId`; an
  upgrade's `useId` and `patch.chooseId`.
- **`effect-schema/validate.ts`**: `validateEffect(kind, text, schemaVersion)` (write: refuses an unknown
  `schemaVersion`; never throws), `validateEffectValue(kind, value)`, `readEffect(kind, text, schemaVersion)` (read: an
  unknown version or a text that no longer validates is `{mode: "text", reason, issues}`, never a throw),
  `EFFECT_SCHEMA_VERSION = 1`.
- **`effect-schema/dry-run.ts`**: `dryRun(kind, entry)` runs every use through the pure runner (`run`, `runFeature`,
  the adversary `run`) on a fixture PC, an adversary target and an ally, with `fixedRng()`; each use returns its plan's
  steps or the runner's refusal (`reason`, `detail`); a throw becomes `reason: "error"`. Over the SRD: 1,394 uses run,
  478 refuse (requirement, cost, choice, targets), none errors.

## Tests

- `tests/unit/homebrew/effect-schema-drift.test.ts`: the committed descriptor equals a fresh generation; it holds every
  field of `CardUse`, `Upgrade`, `UpgradePatch`, `AdversaryFeatureUse`, `FeatureEffect` (key lists the compiler checks
  against the types), every `STEP_KINDS`, `ADVERSARY_STEP_KINDS` and `ADVERSARY_TRIGGER_KINDS`, and the docs.
- `tests/unit/homebrew/effect-schema-srd.test.ts`: 196 card, 277 feature and 267 adversary entries validate and come
  back equal; the dry run over all of them never errors.
- `tests/unit/homebrew/effect-schema.test.ts`: refusals with paths (unknown kind, unknown / missing field, wrong type,
  enum, duplicates, dangling references, every limit, a 10,000-deep text, bad JSON), schemaVersion on write and read,
  dry run plans and refusals, lazy schema.

## Open questions

1. **Where `schemaVersion` lives.** Taken as the row's `schemaVersion` (architecture 1), passed to `validateEffect` /
   `readEffect`; the effect text itself is the bare entry. If HB1 puts it inside the JSON text instead, `readEffect`
   needs a thin wrapper.
2. **Adversary entry = the adversary's feature list** (matches "267 adversary effect entries" and the 24 KB cap sized on
   Archmage). A per-feature write (rule 12) would send the whole list or validate one element with
   `validateEffectValue("adversary", [feature])`.
3. **Limits are a narrow reading**: whole numbers within ±100 and 500-character texts. A GM may want larger numbers
   (gold?) or longer manual text. The 24 KB figure also appears in HB1's `src/lib/homebrew/limits.ts` (row / table
   caps); the merge should keep one constant.
4. **Not checked as references**: picks the table supplies at run time without a declared step (`choice` on `trait` /
   `weaponTrait` mods and `setStance`, `moveLimit.direction.choice`, `delegate` `choiceFrom`: Versatile Fighter, CB
   p.330; Beastform, CB p.30), and ids outside the entry (feature ids, other features' options, adversary ids in
   `summon` / `changeForm`). Those need the campaign's overlay (HB1) and belong to the save path.
5. **Dry run fixture**: upgrades are not applied (no sheet), `choices` take their minimum, `choose` steps their first
   option(s), the adversary has the spotlight and Fear is confirmed. Reactions without a trigger context may refuse.
6. **Descriptor size**: 183 KB of source (about 128 KB of JSON, a fifth of it docs). Only `schema.ts` imports it; keep
   it off initial bundles (the Homebrew route or `next/dynamic`, HB editor tracers).
