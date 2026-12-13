# TASK-HB11: Effect editor, part 1: uses, steps, dice, amounts, costs, ranges, durations

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB11, bead dcm-jh6d.73. Branch `hb11-effect-editor-1` from
master (HB1-HB6, LT1 merged).

## Goal

On a domain card the GM can add, remove, duplicate and reorder uses and steps, and edit dice, amounts, costs, limits,
ranges and durations in forms built from the descriptor, with errors next to the field; the result runs at the table.

## Done

- **Pure model, `src/lib/homebrew/editor/`** (no React, no DOM; the phone reuses it in PH2):
  - `state.ts`: the draft is the entry's JSON value. `EditOp` (`set`, `unset`, `insert`, `remove`, `move`,
    `duplicate`) applied by `applyEdit(draft, op)` without changing the old draft; `openEffect(text)`,
    `effectText(draft)` (compact JSON: opening and saving without an edit gives the same text), `newCardEffect(cardId)`,
    `getAt`, `freshId`, `idsIn`, `withFreshId`, `canMove`. A duplicated item with an `id` gets a fresh one.
  - `form.ts` (imports the descriptor): `resolveNode`, `rootNode(kind)`, `variantsOf(node, key?)` (a union's or
    enum's choices, nested unions flattened, each with a label and a help line), `variantOf(variants, value)`,
    `fieldsOf(node)` (fields in descriptor order with labels and help, `kind` left to the variant select),
    `isStepList`, `defaultValue(node)` (text empty, numbers 1, first enum value / variant, required fields only),
    `switchedValue(current, variant)` (a new kind keeps the fields both share: `to`, `when`, `note`, `amount`),
    `newItem(listNode, draft, variant?)` (fresh id; a new use is "New use"), `formGaps(node, value)` (every part the
    forms cannot show; empty for all 196 SRD cards), `helpText(doc)` (JSDoc without plan bookkeeping, first sentence).
  - `summary.ts`: one line per step (`stepSummary`: "Deal 1d8+1 physical damage to the targets, on a hit", "Mark 1
    Stress (you)", "Optional: … (1 Hope), 1 step", "Choose: … (3 options)") and per use (`summarizeUse`: "Action ·
    1 Hope · once per rest · 3 steps"); `diceText`, `numberText`, `costText`, `limitText`, `durationText`, `gateText`.
  - `check.ts`: `checkDraft(kind, draft)` runs HB2's `validateEffect` on the draft's text (shape, limits, references,
    size: what the server checks) and keeps messages by path; `messagesAt(check, path)`; `describePath` /
    `fixMessage` say where in words ("Use 1 “Vicious Entangle”, step 1 (Deal 1d8+500 …), Roll, Dice, Plus, Value:
    Must be a whole number from -100 to 100.").
  - `words.ts`: `humanize`, `fieldLabel`, `itemNoun`, `itemPlace` (["uses", 0, "steps", 2] -> "Use 1, step 3").
- **Web editor, `src/components/homebrew/effect-editor/`**: `EffectsPanel { text, cardId, readOnly, busy, onSave }`.
  `fields.tsx` draws any descriptor node: text / number / yes-or-no inputs, a select for a choice of values, a union
  as its variant select plus the variant's fields, an object's fields (simple ones side by side; absent optional ones
  behind "Add a part"; Remove on present optional ones), a list with per-item title and summary, Up / Down /
  Duplicate / Remove (a toolbar; Alt+ArrowUp / Alt+ArrowDown move the item and focus follows it) and "Add <noun>"
  with a kind select for union items (steps, costs, conditions, modifiers). One renderer per node shape, never one
  form per step kind, so every part (triggers, targets, areas included) has a form and none shows as JSON. Messages
  sit under their field (`aria-invalid`, `aria-describedby`); "Fix before saving" lists the first five above Save.
  Save is off while the validator refuses or nothing changed; Discard drops the draft. The draft is an override over
  the saved text (null = not edited), so another GM's save shows while nothing is being edited (rule 13).
- **Card editor** (`src/components/homebrew/cards/index.tsx`): the Effects (JSON) textarea is replaced by
  `EffectsPanel`, loaded with `next/dynamic` when a card opens (the descriptor and zod stay off the page's first load
  and off every other route). A card without effects keeps its line and gets "Add effects" (`{ cardId, uses: [] }`;
  `cardId` = `basedOn` or `hb-<key>`, the resolver sets it on read anyway). The server check (`homebrewCards.update`
  change `effects`, HB3) is unchanged.

## API for later tracers

```ts
// src/lib/homebrew/editor (pure)
applyEdit(draft, op: EditOp); openEffect(text); effectText(draft); newCardEffect(cardId); getAt(draft, path); freshId(draft, base);
rootNode(kind); variantsOf(node, key?); variantOf(variants, value); fieldsOf(node); defaultValue(node); switchedValue(value, variant);
newItem(listNode, draft, variant?); isStepList(node); formGaps(node, value); helpText(doc);
stepSummary(step); summarizeUse(use); diceText; numberText; costText; limitText; durationText; gateText;
checkDraft(kind, draft); messagesAt(check, path); describePath(draft, path); fixMessage(draft, issue);
humanize; fieldLabel; itemNoun; itemPlace
// web
<EffectsPanel text cardId readOnly busy onSave />   // src/components/homebrew/effect-editor (load with next/dynamic)
<EditorProvider value={{ draft, check, readOnly, edit }}><ObjectFields node path hide /></EditorProvider>   // fields.tsx
```

HB12 / HB14: `EffectsPanel` is card-only (`checkDraft("card", …)`, root `card`, hides `cardId`); a feature editor
passes its own kind and root through `EditorProvider` + `ObjectFields` the same way.

## Out-of-owns changes needed

1. `tests/e2e/homebrew-card.spec.ts` (HB3) lines 60-64 use the removed "Effects (JSON)" textarea. Replace them with
   the editor (the same edit this tracer's spec makes):

   ```ts
   const step1 = editor.getByTestId("hb-fx-item-uses[0].steps[0]");
   await step1.getByRole("combobox", { name: "Die" }).selectOption({ label: "d12" });
   await editor.getByRole("button", { name: "Save effects" }).click();
   ```

   (`editor` there is the card editor; the effect editor is inside it.) Until then that spec fails at `getByLabel("Effects (JSON)")`.

## Checks

- `pnpm typecheck:web`, `pnpm lint`: pass (0 errors; 55 warnings, all already in apps/mobile).
- vitest (`--maxWorkers=2`): `tests/unit/homebrew/editor-model.test.ts` (11: all 196 SRD cards open with no form gap,
  validate and save back byte-equal; edits; summaries; messages), `tests/unit/homebrew/effect-editor.test.tsx` (9),
  `tests/unit/homebrew/library.test.tsx` (HB6's, unchanged, 6): pass.
- e2e (ports 3124 / 3360, servers started by hand, `E2E_REUSE_SERVERS=1`; the managed Convex server did not come up
  within its timeout on the loaded machine): `tests/e2e/homebrew-effect-editor.spec.ts`: pass, including
  `expectNoSeriousA11yViolations` on the card editor with the effect editor open.
- `scripts/perf/bundle.mjs`: `/campaigns/[campaignId]/homebrew` initial JS 1,037 KB raw / 397 KB gzip (HB3 noted
  1,029 before HB6), async 543 KB (the effect editor, descriptor and zod load there, on opening a card); no watched
  module besides `src/lib/srd/domain-cards.ts` (HB3's copy search) on initial JS, zod not among them. Other routes:
  `/campaigns/[campaignId]` 1,173, `party/[characterId]` 1,930, `adversaries` 1,058 (none imports the editor).

## Open questions

1. **Raw JSON is gone.** The acceptance says no part shows as JSON, so the JSON textarea was removed rather than kept
   as an "advanced" view. A text that no longer parses shows "The stored effect is not valid JSON." and nothing to
   edit (it cannot be written by this editor; Restore of an earlier version is the way back).
2. **Help lines** come from the vocabulary's JSDoc (first sentence, plan bookkeeping such as `NV4:` stripped). Some
   read technical (book page refs, engine terms); a curated wording per field is left to HB14.
3. **Friendly forms**: every part uses the generic renderer; the only special wording is dice (`d4`…`d20` for die
   fields) and the step / use summaries. Compact dice rows ("2 d6 + 3" on one line) and per-kind layouts are HB14's.
4. **Duplicate** gives the copied item's own `id` a fresh value; ids nested inside it (a `choose` inside a duplicated
   step of the same use) keep theirs, and the validator names the clash ("Two choices or steps of this use have the id …") for the GM to rename.
5. **Dry run** is not run in the browser (it pulls in the runners); the server still dry-runs on save and refuses with
   the use id and detail, shown in the card editor's alert.
6. **Empty number field** is kept as `null` while typing, so the field shows "Must be a number." instead of jumping
   back to a value.
