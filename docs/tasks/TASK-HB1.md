# TASK-HB1: Foundation: tables, ids, overlay, resolver, loader, switch

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB1, bead dcm-jh6d.73. Branch `hb1-foundation` from master
(rebased on HB2).

## Goal

A campaign can hold homebrew rows of every type, and one resolver shared by server and client answers "which card /
feature / weapon / armor / adversary does this id mean in this campaign": a replacing row wins over the SRD entry, a
beside id resolves to its row, an archived replacing row gives the original back.

## Done

- **Tables** (`convex/tables/homebrew.ts`, validators `convex/lib/validators/homebrew.ts`): `homebrewCards`,
  `homebrewFeatures`, `homebrewItems` (union on `kind`: weapon / armor / loot), `homebrewRevisions`. Every row:
  `campaignId`, `key`, `mode`, `basedOn?`, typed printed fields, `schemaVersion`, `effects?` (JSON text), `version`,
  `archivedAt?`, times. Indexes `by_campaign_key`, `by_campaign_basedOn` (revisions: `by_entry_version`, `by_campaign`).
  No `v.any`. `customAdversaries` gained the same optional fields and both indexes (widened).
- **Counts**: `campaigns.homebrewCounts?` `{cards, features, items, adversaries}`; changes only on create (CD10).
  `campaigns.get` / `list` return `hasHomebrew` (cards + features + items > 0; adversaries never reach players).
- **Sheet** (widened, optional): `homebrewFeatures?` (<= 20 feature ids), inventory line `ref?` + `count?` (zod and
  Convex validators).
- **Pure modules** (no SRD list, checked by `tests/unit/homebrew/resolver-imports.test.ts`):
  `src/lib/homebrew/types.ts` (row shapes, `HomebrewContent`, `HOMEBREW_SCHEMA_VERSION` = HB2's
  `EFFECT_SCHEMA_VERSION`), `ids.ts`, `limits.ts` (row / table caps; the per-row byte cap is HB2's
  `EFFECT_LIMITS.bytes`), `overlay.ts`.
- **Resolver leaves** `src/lib/homebrew/resolve/*` (each imports only its own list): `card`, `card-effect`, `feature`,
  `feature-effect`, `weapon`, `armor`, `adversary`, `adversary-effects`, `loot` (overlay only until LT2), plus
  `effects.ts` (the light effect-text reader).
- **Server** `convex/lib/homebrew.ts`: `contentOf`, `homebrewRowsOf`, `insertHomebrew`, `assertOneLiveReplace`,
  `assertVersion`, `assertEffectsRoom`, `saveRevision`, `homebrewCountsOf`, `hasPlayerHomebrew`.
- **Switch** `homebrew` (`src/lib/admin/features.ts`): `defaultMode: "owner"` (Only me), `defaultModeOf(key)`;
  `featureMode` uses it; `features.mine` returns `homebrew`. Read for the campaign's GM, never for the caller.
- **Errors** `src/lib/errors/homebrew.ts`: `HOMEBREW_CHANGED`, `HOMEBREW_LIMIT`, `HOMEBREW_REPLACED`,
  `HOMEBREW_KEY_TAKEN`, `HOMEBREW_UNKNOWN`.
- **Purge / export**: `convex/cleanup.ts` deletes the four tables by campaign (revisions first); `EXPORTED_TABLES` lists
  them. No public function is added (no authz entries needed).

## API for later tracers

```ts
// server
const overlay = await contentOf(ctx, ctx.campaign);        // memoized per call (keyed on ctx.db), empty at no read when counts are 0 or the GM's switch is off
const rows = await homebrewRowsOf(ctx, ctx.campaign);       // HomebrewContent incl. adversaries: strip them for players
await insertHomebrew(ctx, campaignId, "homebrewCards", row); // key check, caps, one live replace, counts
await assertOneLiveReplace(ctx, table, campaignId, basedOn, exceptId); // call on setMode("replace") and on restore from archive
assertVersion(row, args.version);                           // HOMEBREW_CHANGED
await assertEffectsRoom(ctx, table, campaignId, text, exceptId);
await saveRevision(ctx, { campaignId, table, entryId, version, snapshot, createdBy });
// pure / client
const overlay = buildOverlay(content);                      // NO_HOMEBREW for no campaign
resolveCard(overlay, id); resolveCardEffect(overlay, id); resolveFeature(overlay, id); resolveFeatureEffect(overlay, id);
resolveWeapon(overlay, id); resolveArmor(overlay, id); resolveLoot(overlay, id);
resolveAdversary(overlay, id); resolveAdversaryEffects(overlay, id); resolveAdversaryFeatureEffect(overlay, id, feature);
homebrewId(key); homebrewFeatureId(source, key); parseHomebrewId(id); homebrewKeyFor(name, takenKeys);
```

Resolved entries carry `homebrew?: { key, mode, version, archived }` for the Homebrew mark. A copy keeps its original's
`source` / `art` / `page` / `frameId`; an entry made from scratch reads as `core` without art.

## Checks

- `pnpm typecheck`, `pnpm lint`: pass.
- vitest (`--maxWorkers=2`): `tests/unit/homebrew/{ids,resolver,resolver-imports}.test.ts`,
  `tests/convex/homebrew-foundation.test.ts`, `tests/convex/features.test.ts`, plus authz-matrix,
  unauthenticated-sweep, admin-export, campaigns, custom-adversaries, use-feature: pass. schema-guard, cleanup and
  feature-gating fail on this branch alone; the patch below (outside HB1's owns) makes them pass (verified).

## Open questions

1. **Out-of-owns test edits (needed at merge).** A new table must be classified in `tests/convex/schema-guard.test.ts`
   and seeded in `tests/convex/cleanup.test.ts`; `tests/convex/feature-gating.test.ts:102` expects every flag on when
   signed out, which Homebrew (Only me) is not. Patch (applied and verified, then reverted):

```diff
diff --git a/tests/convex/cleanup.test.ts b/tests/convex/cleanup.test.ts
index 4fea819e..c98ed242 100644
--- a/tests/convex/cleanup.test.ts
+++ b/tests/convex/cleanup.test.ts
@@ -148,6 +148,12 @@ async function seedCampaign(t: Test, userId: Id<"users">, deletedAt: number | un
       createdAt: now,
       updatedAt: now,
     });
+    // Homebrew (HB1): one row of each table; the revision references the card.
+    const hb = { campaignId: c, mode: "beside" as const, schemaVersion: 1, version: 1, createdAt: now, updatedAt: now };
+    const cardId = await ins("homebrewCards", { ...hb, key: "card", name: "Card", domain: "arcana", level: 1, type: "spell", recallCost: 1, text: "" });
+    await ins("homebrewFeatures", { ...hb, key: "feat", source: "class", name: "Feat", text: "" });
+    await ins("homebrewItems", { ...hb, key: "coin", kind: "loot", name: "Coin", lootKind: "item", text: "" });
+    await ins("homebrewRevisions", { campaignId: c, table: "homebrewCards", entryId: cardId, version: 1, snapshot: "{}", schemaVersion: 1, createdAt: now, createdBy: userId });
     const encounterId = await ins("encounters", { campaignId: c, name: "Ambush", status: "running", pcs: 4, adjustments: ["hard"], gmTurn: 1, createdAt: now, updatedAt: now });
     const instance = { campaignId: c, encounterId, order: 0, summoned: false, hp: 0, stress: 0, defeated: false, conditions: [], tags: [], spotlights: 0, spotlightTurn: 1, updatedAt: now };
     const stats = { difficulty: 12, major: 7, severe: 12, hpMax: 6, stressMax: 3 };
diff --git a/tests/convex/feature-gating.test.ts b/tests/convex/feature-gating.test.ts
index 70d28593..1347bf0d 100644
--- a/tests/convex/feature-gating.test.ts
+++ b/tests/convex/feature-gating.test.ts
@@ -99,7 +99,8 @@ describe("inert switches (N2 a)", { timeout: 60_000 }, () => {
     const after = await s.player.query(api.features.mine, {});
     expect(after).toEqual(before);
     expect([after.journal, after.shareLinks]).toEqual([true, true]);
-    expect(await s.t.query(api.features.mine, {})).toEqual(Object.fromEntries(FEATURE_KEYS.map((k) => [k, true])));
+    // Homebrew defaults to Only me (plan homebrew HB1), so it is off when signed out.
+    expect(await s.t.query(api.features.mine, {})).toEqual({ ...Object.fromEntries(FEATURE_KEYS.map((k) => [k, true])), homebrew: false });
     expect(await s.webPass(s.ids.player)).toBe(true);
   });
 });
diff --git a/tests/convex/schema-guard.test.ts b/tests/convex/schema-guard.test.ts
index 10fead17..32965565 100644
--- a/tests/convex/schema-guard.test.ts
+++ b/tests/convex/schema-guard.test.ts
@@ -120,6 +120,12 @@ const CAMPAIGN_SCOPED = [
   "encounters",
   "encounterAdversaries",
   "customAdversaries",
+  // Plan homebrew HB1: a campaign's homebrew entries and their last versions, bounded per campaign (rowsPerTable,
+  // revisionsPerEntry); purged with the campaign.
+  "homebrewCards",
+  "homebrewFeatures",
+  "homebrewItems",
+  "homebrewRevisions",
   "combatMaps",
   "combatTokens",
   "sessions",
```

2. **`convex/features.ts` (not owned)** `list` and `setMode`'s audit `from` use `DEFAULT_FEATURE_MODE`, so the admin
   page shows Homebrew's unsaved row as Everyone although it behaves as Only me. Fix: `row?.mode ?? defaultModeOf(key)`
   at lines 39 and 52. `tests/convex/features.test.ts` leaves the homebrew row out of the list check until then.
3. **Custom attack modifier as dice text / countdown as label (acceptance item 2) is NOT widened yet.** Widening
   `customAdversaryFields.attack.modifier` to `number | string` and `features[].countdown` to `number | string` changes
   `Doc<"customAdversaries">`, which breaks typecheck in `convex/customAdversaries.ts` (`inputOf`, `create`, `update`)
   and `src/components/adversaries/custom/index.tsx` (`inputOf`), whose `CustomAdversaryInput` /
   `CustomFeature` types (`src/lib/adversaries/custom.ts`) are numbers only. None is HB1's. Suggest: HB5 (owns
   customAdversaries.ts and custom.ts) widens the two validators in `convex/lib/validators/encounters.ts` together with
   those types, or the orchestrator adds that file to HB5. The overlay row type (`HomebrewAdversaryRow`) and
   `resolveAdversary` already accept both shapes.
4. **`customAdversaries.update` uses `ctx.db.replace`** and would drop the new homebrew fields of a homebrew row (HB5).
5. Narrowest readings taken: homebrew cards keep to the ten existing domains; a homebrew row has no book `source` of its
   own (copy: the original's, scratch: `core`); counts include archived rows (holders keep them); `effects` of a card or
   feature is the bare `CardEffect` / `FeatureEffect`, of an adversary the bare `AdversaryFeatureEffect[]` (HB2's
   roots), with `schemaVersion` on the row; the resolver leaves check only the outer shape (`uses` array) instead of
   HB2's `readEffect`, which would pull zod and the descriptor into every bundle that holds the overlay; writes must run
   `validateEffect`. A Hope feature can only be replaced (its id has no slug for a beside id). `hasHomebrew` ignores the
   switch (the provider then gets empty content).
