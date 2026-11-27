# TASK-RB16: Map editor resize odd square, Classic textures, draft-ended toast

Status: Review (E5 done; F2 done but needs a toast host in Edit mode; E6 stopped). Bead dcm-5rhs.30. Plan
`.omc/plans/ready-batch-1126.yaml`, tracer RB16. User answers 2026-11-14 (`.omc/plans/overnight-questions.md`):
E5 "odd centre resize: ask in the dialog", E6 "Classic maps allow textured areas", F2 "toast when the draft ends
elsewhere".

## E5: where the extra square of an odd centred resize goes (done)

- `area-model.ts`: `OddSide = { x: "left" | "right"; y: "above" | "below" }`, `DEFAULT_ODD_SIDE` (right / below, the
  old behaviour), `oddAxes(w, h, newW, newH, anchor)` (an axis is odd when it is centred and changes by an odd number)
  and `sidesFor(..., anchor, odd = DEFAULT_ODD_SIDE)`. The pick decides which side gets the extra added square, or on a
  crop loses the extra removed one. A corner / edge anchor or an even change ignores it.
- `resize-dialog.tsx`: for each odd axis the dialog shows two radios ("The extra column is added/removed on the" Left /
  Right; "The extra row is added/removed" Above / Below), default Right / Below. The summary line, the crop list and
  the `resize` intent all use the picked sides.

## E6: textured areas on Classic maps (stopped, needs files outside owns)

The Classic renderer cannot draw a texture: `src/lib/combat-map/painter.ts` (and its paint worker,
`paint-worker.ts` / `paint-worker-client.ts`) paints an area by its terrain only, `toPaintSpec` in
`src/components/combat-map/map-view/paint-spec.ts` passes no sprite refs, and `map-canvas.tsx` uses the sprite painter
(`src/lib/combat-map/sprites/painter.ts`) only when `style === "sprites"`. Drawing a textured area on Classic needs
sprite image loading and a texture fill in the Classic paint path (or a hybrid path in `map-canvas.tsx`), all outside
this tracer's owns. Per the brief, nothing for E6 was changed: `convex/combatMapAreaEdit.ts` still refuses a texture
on a Classic map (INVALID) and `area-tools.tsx` still hides the picker there.

## F2: toast when the draft ends elsewhere (done in owns; host missing)

- `draft-bar.tsx` already resets the history in an effect when the draft's epoch ends (MF1, an external store synced
  with server data). The same effect now also notices *how* it ended:
  - Publish bumps the published map's `updatedAt` in the same transaction that deletes the draft; Discard does not.
    The bar reads `updatedAt` from `api.combatMaps.list` (`{ campaignId }`, the same subscription the map column
    already holds) and remembers it with the draft row in the existing `seen` ref. Convex delivers both queries from
    one snapshot, so the transition shows both changes together.
  - `endedElsewhere(before, now, endingHere)` (pure, exported) returns "published" / "discarded" / null. Null when
    there was no draft, the same draft is still there (Generate rewrote it: history resets, no toast), this tab ended
    it (`endingHere`, a ref set in the Publish / Discard click handler), or the map list was not loaded.
  - On "published" / "discarded" it pushes `DRAFT_ENDED_TOAST[...]` to the HUD toast store (`hudToasts.push`, neutral
    tone, one key so repeats replace each other): "Draft was published elsewhere" / "Draft was discarded elsewhere".
- React rules: no state is copied from props; the effect was already there to sync the (external) history store and
  now also notifies the (external) toast store once per transition, keyed off refs. No mutation runs from it.
- **Open**: the HUD toast host (`HudToasts`, mounted by `HudShell` in Play) is not mounted in Edit mode, where the
  editor lives, so the toast shows only once the GM switches to Play (its timer starts when it is shown). Fix outside
  owns: mount the host in the Edit layout (`src/app/(gm)/campaigns/[campaignId]/combat-map/page.tsx`) or make
  `HudToasts`' `state` prop optional (`src/components/combat-map/hud/toasts/index.tsx`, it does not read it) and render
  it beside the draft bar.

## Tests

- `tests/unit/area-model-odd-resize.test.ts`: `oddAxes`; `sidesFor` default, left / above, crop, ignored pick.
- `tests/unit/map-editor-resize-odd.test.tsx`: the dialog asks only on odd centred axes, defaults right / below and
  sends the picked sides.
- `tests/unit/map-editor-draft-ended.test.tsx`: `endedElsewhere`; DraftBar toasts on publish / discard elsewhere,
  none on Generate or this tab's own Publish; the history resets in each case.
- No convex test for E6 (not implemented).
