# TASK-RB2: Clear every level-up draft for a character

Plan `.omc/plans/ready-batch-1126.yaml`, tracer RB2. Bead dcm-gv3k.

## Problem

A guided level-up keeps its unconfirmed picks as a `userDrafts` row (kind `levelUp`, one per user and character,
config N4 b). Applying the level-up only cleared the applier's own draft (the client calls `drafts.clear`), so another
editor's draft (the owner's when the GM applied, or the GM's when the owner did) lingered until the 90-day expiry
(`draftsRetention.expire`). Deleting the character left every draft for it behind.

## Change

- `convex/lib/drafts.ts`: `clearLevelUpDrafts(ctx, characterId)` deletes every `levelUp` draft for the character,
  across all users, read through the `by_kind_character` index (`kind`, `characterId`; added on master in 233914f9)
  and bounded by `.take(LEVEL_UP_DRAFTS_MAX)` (64). Only users who edit the character (owner, GM, edit grants) can
  save such a draft, so the real count is a handful.
- `convex/levelUp.ts` `apply`: calls it after the sheet is saved. A refused apply throws first and clears nothing.
- `convex/characters.ts` `remove`: calls it before the character is deleted.

## Other deletion paths

- Campaign purge (`convex/cleanup.ts`) deletes characters together with every `userDrafts` row of the campaign
  (`by_campaign`), level-up drafts included. No change needed.
- Account purge (`convex/accountPurge.ts`) deletes the user's own drafts. It does not delete characters.
- There is no other single-character delete path.

## Tests

`tests/convex/level-up-drafts-clear.test.ts`: the owner's and the GM's drafts for a character both vanish after the
GM applies a level-up and after the GM deletes the character; another character's drafts and a wizard draft stay;
a refused apply (`LEVEL_UP_RULE`) clears nothing. `tests/convex/drafts.test.ts` and `tests/convex/level-up.test.ts`
stay green.
