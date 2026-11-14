import { migrations } from "../lib/migrations";

/**
 * W3S0 (rule switches wave 3, epic dcm-jh6d part A, bead dcm-bxp.134; user answer Q12 a, 2026-11-09): M4 Out-of-range
 * targets moves from Campaign settings > At the table (`campaigns.tableSettings.outOfRange`, `ask` / `refuse`, unset =
 * `ask`) into House rules (`campaigns.ruleModes.outOfRange`, `book` = Ask the GM / `refuse` / `manual`, unset = `book`).
 * Widen -> migrate -> narrow (CD4): W3S0 widened `ruleModes`; this copies the table setting; tracer WF then switches
 * the readers to `ruleMode(campaign, "outOfRange")` and removes the table setting, after this has run.
 *
 * Until WF merges, the table setting is the only one a GM can change (the House rules row says "Coming soon"), so this
 * mirrors it: `ruleModes.outOfRange` ends as `refuse` when the table setting is `refuse`, otherwise Book. A row that
 * already matches is not written. Idempotent, so rerun it (`reset: true`) right before the deploy that ships WF, to
 * pick up any table setting changed since the first run.
 *   npx convex run migrations/run:run '{fn: "migrations/outOfRange:copyTableSetting", dryRun: true}'
 *   npx convex run migrations/run:run '{fn: "migrations/outOfRange:copyTableSetting"}'
 */
export const copyTableSetting = migrations.define({
  table: "campaigns",
  migrateOne: (_ctx, row) => {
    const wanted: "book" | "refuse" = row.tableSettings?.outOfRange === "refuse" ? "refuse" : "book";
    const current = row.ruleModes?.outOfRange ?? "book";
    if (current === wanted) return;
    return { ruleModes: { ...(row.ruleModes ?? {}), outOfRange: wanted } };
  },
});

/**
 * M4 narrow, step 1 (bead dcm-bxp.134.1): `copyTableSetting` copies but leaves `tableSettings.outOfRange` stored, and
 * nothing reads it any more (WF moved every reader to `ruleMode(campaign, "outOfRange")`). This unsets it on every
 * campaign (deleted and archived ones too) so the narrow can drop the field from `storedTableSettingsValidator`:
 * Convex refuses a schema push that no longer allows a stored field. The other table settings stay as they are; a
 * `tableSettings` left empty is unset as a whole (unset resolves to the defaults, as `{}` does). A campaign without
 * the field is not written. Idempotent, so `reset: true` is safe. Run it on dev, then prod, after `copyTableSetting`
 * and before the deploy that ships the narrow (CD4 widen -> migrate -> narrow):
 *   npx convex run migrations/run:run '{fn: "migrations/outOfRange:unsetTableSetting", dryRun: true}'
 *   npx convex run migrations/run:run '{fn: "migrations/outOfRange:unsetTableSetting"}'
 */
export const unsetTableSetting = migrations.define({
  table: "campaigns",
  migrateOne: (_ctx, row) => {
    if (row.tableSettings?.outOfRange === undefined) return;
    const rest = { ...row.tableSettings };
    delete rest.outOfRange;
    return { tableSettings: Object.keys(rest).length > 0 ? rest : undefined };
  },
});
