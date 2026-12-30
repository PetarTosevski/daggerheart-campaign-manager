/**
 * The homebrew sweep (plan homebrew, tracer HB21). One campaign where the GM replaced one entry of every type: a domain
 * card, two features (a Hope feature that is used and a passive that is worked into the thresholds), a weapon, an armor, a
 * loot item and an adversary. Ash holds them all and has played them against the replaced Bear, so the lists, feeds,
 * prompts and results have rows. Then EVERY public query the runtime inventory finds is called as the GM and as Ash's
 * player, with the arguments of its authz matrix entry, and no answer may hold:
 *
 * - a canary of an original: its printed name or words, or its numbers (alone or worked into Ash's numbers);
 * - for a player: a canary of the campaign's adversary block (its words, attack, features and numbers).
 *
 * The queries come from `publicFunctions()` (which the authz matrix guard keeps equal to the matrix), so a query added
 * tomorrow is swept the day it lands. One that refuses must be in `REFUSED` with the reason, so a call that never reached
 * its content can't pass for a clean one. `SHOWS` is the control: the reads known to show each entry do show the
 * campaign's version, so the canaries are in reach of the sweep. docs/tasks/TASK-HB21.md.
 */
import { getFunctionName, makeFunctionReference } from "convex/server";
import { beforeAll, describe, expect, it } from "vitest";

import { api } from "../../convex/_generated/api";
import type { TableNames } from "../../convex/_generated/dataModel";
import { readSheet, saveSheet } from "../../convex/lib/characterSheet";
import { derivedDefense, derivedThresholds } from "../../src/lib/domain/characters/derived";
import { itemFeatureId } from "../../src/lib/domain/feature-effects/ids";
import { fromSrd } from "../../src/lib/adversaries/custom";
import { NO_HOMEBREW } from "../../src/lib/homebrew/overlay";
import { ADVERSARIES } from "../../src/lib/srd/adversaries";
import { cardEffect } from "../../src/lib/srd/card-effects/index";
import { featureEffect } from "../../src/lib/srd/feature-effects/index";
import type { CharacterSheet } from "../../src/lib/validation/characters";
import type { Area, Entry } from "./authz/harness";
import { publicFunctions, type PublicFunction } from "./authz/inventory";
import { NAME_HINTS, synthArgs } from "./authz/synth";
import { buildWorld, type Role, type World } from "./authz/world";
import { handingBack, key } from "./helpers";

declare global {
  interface ImportMeta {
    glob(pattern: string, options: { eager: true; import: "default" }): Record<string, unknown>;
  }
}

const AREAS = Object.values(import.meta.glob("./authz/*.entries.ts", { eager: true, import: "default" }) as Record<string, Area>);

// ---------------------------------------------------------------- the entries

const CARD = "cinder-grasp";
const HOPE = "hope:warrior";
const SHELL = "ancestry:galapa:shell";
const BEAR = ADVERSARIES.find((a) => a.id === "bear")!;

/** What the book prints for the replaced entries: never in an answer (whole words, as printed). */
const BOOK: Record<string, RegExp[]> = {
  card: [/\bCinder Grasp\b/, /instantly bursts into flames/, /\b1d20\s?\+\s?3\b/],
  feature: [/\bNo Mercy\b/, /\+1 to attack rolls until your next rest/, /\+1 bonus to your attack rolls/, /damage thresholds equal to your Proficiency/],
  weapon: [/\bBroadsword\b/, /"d8 phy"/, /"Reliable"/],
  armor: [/\bChainmail Armor\b/, /"-1 to Evasion"/],
  loot: [/\bPremium Bedroll\b/, /you automatically clear a Stress/],
  adversary: [/\bBear\b/, /\bOverwhelming Force\b/, /\bBite\b/, /"Claws"/, /thick fur/, /1d8\+3 phy/, /\bAmbusher\b/, /Climb, defend territory/],
};

/** What only the campaign's version prints: `SHOWS` finds it, and a player never gets the adversary's. */
const OWN: Record<string, RegExp> = {
  card: /Canary Ember/,
  feature: /Canary Mercy/,
  weapon: /Canary Blade/,
  armor: /Canary Mail/,
  loot: /Canary Bedroll/,
  adversary: /Canary Ursine/,
};
const BLOCK_WORDS = [/Canary Rend/, /Canary Swipe/, /ursine words/, /ursine motives/, /1d8\+33/, /Canary Lore/];

const STATS = { difficulty: 23, major: 19, severe: 37, hpMax: 11, stressMax: 8 };

/** The control: reads that show each entry, as the GM or as Ash's player. */
const SHOWS: Record<string, { gm?: string[]; player?: string[] }> = {
  card: { gm: ["homebrew:library", "homebrewCards:list", "combatHud:playerResults"], player: ["homebrew:content", "combatCardsReads:hand", "combatCardsReads:pending", "feed:list", "journalLog:list"] },
  feature: { gm: ["homebrewFeatures:list"], player: ["homebrew:content", "combatFeaturesReads:drawer", "combatHud:sheet", "charactersReads:get", "charactersReads:listByCampaign", "feed:list", "journalLog:list"] },
  weapon: { gm: ["homebrewItems:list", "combatHud:playerResults"], player: ["homebrew:content", "feed:list", "journalLog:list"] },
  armor: { gm: ["homebrewItems:list"], player: ["homebrew:content"] },
  loot: { gm: ["homebrewItems:list"], player: ["homebrew:content", "combatFeaturesReads:drawer", "combatHud:sheet", "charactersReads:get", "feed:list"] },
  adversary: { gm: ["customAdversaries:list", "encounters:get", "homebrew:library", "combatTokensReads:list", "adversaryActionsReads:windows", "combatVision:previewAs"] },
};

/** Where a player reads a revealed adversary's name, as for any adversary: its token, its attack on them, a use aimed at it, the feed. */
const NAMED_TO_PLAYERS = ["adversaryActionsReads:pending", "combatActionsReads:forRoll", "combatCardsReads:pending", "combatVision:playerView", "featurePrompts:chargeOptions", "feed:list", "journalLog:list"];

/** Queries that refuse the GM or the player here whatever homebrew the campaign has, by code. */
const OWNER_ONLY = "the app owner's admin pages: no campaign content but counts, and nobody else gets in";
const OTHER_FRAME = "another frame's tracker: this campaign is Witherwild, and trackers hold none of these entries";
const NO_ROW = "reads one row this world does not have (a conversation, a book, a notes page, an overseer session): free text people typed";
const REFUSED: Record<string, string> = {
  ...Object.fromEntries(
    [
      "adminAccountActions:statuses", "adminAccounts:accounts", "adminBackstory:settings", "adminExport:status", "adminLibrary:ingestStatus", "adminLibrary:list",
      "adminLorekeeper:useByCampaign", "adminMaintenance:backups", "adminMaintenance:keys", "adminOverview:alerts", "adminOverview:audit",
      "adminOverview:campaigns", "adminOverview:stats", "appAdmin:settings", "features:list", "lorekeeperLimitRequests:list",
    ].map((name) => [name, OWNER_ONLY]),
  ),
  ...Object.fromEntries(
    ["trackers/ageOfUmbra:get", "trackers/ageOfUmbra:pyreMap", "trackers/andaluria:get", "trackers/colossus:get", "trackers/horizon:crawl", "trackers/horizon:get", "trackers/weredragon:get"].map((name) => [name, OTHER_FRAME]),
  ),
  ...Object.fromEntries(
    ["backstory:getConversation", "backstory:listMessages", "backstorySummary:status", "lorekeeper:getConversation", "lorekeeper:listMessages", "lorekeeperLibrary:pageText", "notesEntries:entries", "notesJournals:journalView", "notesSharing:recipients", "overseer:session", "overseer:transcript"].map((name) => [name, NO_ROW]),
  ),
  "countdownRolls:preview": "rolls a countdown's dice from its arguments; it reads no entry",
};

/** Arguments for this world where the matrix entry's name something else (the entry asks for the book Bear's Bite). */
const ARGS: Record<string, Record<string, unknown>> = { "adversaryActions:featureAsk": { feature: "Canary Rend 1" } };

// ---------------------------------------------------------------- the world

async function setup() {
  const w = await buildWorld();
  const { t, campaignId, characterA } = w;
  const gm = w.as("gm");
  const player = handingBack(w.as("player"), gm, campaignId);
  const base = (rowKey: string, basedOn: string) => ({ campaignId, key: rowKey, mode: "replace" as const, basedOn, schemaVersion: 1, version: 1, createdAt: 1, updatedAt: 1 });
  const words = (value: object, swaps: [string, string][]) => swaps.reduce((s, [from, to]) => s.replaceAll(from, to), JSON.stringify(value));

  await t.run(async (ctx) => {
    await ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner });
    await ctx.db.insert("homebrewCards", {
      ...base("ember", CARD),
      name: "Canary Ember",
      domain: "arcana",
      level: 1,
      type: "spell",
      recallCost: 3,
      text: "Canary ember words.",
      effects: words(cardEffect(CARD)!, [["Cinder Grasp", "Canary Ember"], ['"plus":3', '"plus":41'], ['"range":"melee"', '"range":"veryClose"']]),
    });
    await ctx.db.insert("homebrewFeatures", {
      ...base("mercy", HOPE),
      source: "hope",
      name: "Canary Mercy",
      text: "Canary mercy words.",
      effects: words(featureEffect(HOPE)!, [["No Mercy", "Canary Mercy"], ["+1 to attack rolls until your next rest", "+5 canary"], ['"delta":{"kind":"fixed","value":1}', '"delta":{"kind":"fixed","value":5}']]),
    });
    await ctx.db.insert("homebrewFeatures", {
      ...base("husk", SHELL),
      source: "ancestry",
      name: "Canary Husk",
      text: "Canary husk words.",
      effects: JSON.stringify({ featureId: SHELL, source: "ancestry", owner: "galapa", uses: [{ id: "main", name: "Canary Husk", activation: { kind: "passive" }, steps: [], mods: [{ kind: "stat", stat: "majorThreshold", delta: { kind: "fixed", value: 13 } }, { kind: "stat", stat: "severeThreshold", delta: { kind: "fixed", value: 13 } }] }] }),
    });
    await ctx.db.insert("homebrewItems", { ...base("blade", "broadsword"), kind: "weapon", name: "Canary Blade", slot: "primary", category: "physical", tier: 1, trait: "agility", range: "Far", damage: "d12+23 phy", damageType: "physical", burden: "one-handed", feature: null });
    await ctx.db.insert("homebrewItems", { ...base("mail", "chainmail-armor"), kind: "armor", name: "Canary Mail", tier: 1, baseThresholds: { major: 31, severe: 57 }, baseScore: 9, feature: null });
    await ctx.db.insert("homebrewItems", {
      ...base("bedroll", "premium-bedroll"),
      kind: "loot",
      lootKind: "item",
      name: "Canary Bedroll",
      text: "Canary bedroll words.",
      effects: JSON.stringify({ featureId: itemFeatureId("premium-bedroll"), source: "class", owner: "premium-bedroll", uses: [{ id: "main", name: "Canary Bedroll", activation: { kind: "action" }, steps: [{ kind: "clear", to: "self", track: "stress", amount: { kind: "fixed", value: 1 } }] }] }),
    });
    await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { cards: 1, features: 2, items: 3, adversaries: 0 } });
  });
  const { basedOn, ...bear } = fromSrd(BEAR);
  const { customId } = await gm.mutation(api.customAdversaries.create, {
    campaignId,
    adversary: {
      ...bear,
      name: "Canary Ursine",
      description: "ursine words",
      motives: "ursine motives",
      difficulty: STATS.difficulty,
      thresholds: { major: STATS.major, severe: STATS.severe },
      hp: STATS.hpMax,
      stress: STATS.stressMax,
      attack: { modifier: 6, name: "Canary Swipe", range: "Far", damage: "1d8+33 phy" },
      experiences: [{ name: "Canary Lore", value: 4 }],
      features: bear.features.map((f, i) => ({ ...f, name: `Canary Rend ${i}`, text: `ursine words ${i}` })),
      effects: words(JSON.parse(bear.effects!) as object, bear.features.map((f, i): [string, string] => [f.name, `Canary Rend ${i}`])),
    },
    basedOn,
    mode: "replace",
    idempotencyKey: key(),
  });

  // Ash holds the originals' ids, as a sheet from before the edits does.
  const sheetOf = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", characterA))!.sheet));
  const edit = (patch: (s: CharacterSheet) => Partial<CharacterSheet>) =>
    t.run(async (ctx) => {
      const s = readSheet((await ctx.db.get("characters", characterA))!.sheet);
      await saveSheet(ctx, characterA, { ...s, ...patch(s) });
    });
  await edit((s) => ({
    ancestry: { kind: "single", id: "galapa" },
    primaryWeaponId: "broadsword",
    secondaryWeaponId: undefined,
    armorId: "chainmail-armor",
    hope: 6,
    stress: 1,
    domainCards: { owned: [CARD], loadout: [CARD] },
    inventory: [...s.inventory, { id: "bedroll", name: "Canary Bedroll", ref: "premium-bedroll" }],
  }));

  // A live map, a running encounter with the replaced Bear, the two tokens side by side.
  const { mapId } = await gm.mutation(api.combatMaps.create, { campaignId, size: "medium", idempotencyKey: key() });
  const { encounterId } = await gm.mutation(api.encounters.create, { campaignId, name: "Den", idempotencyKey: key() });
  const { instanceIds } = await gm.mutation(api.encounters.addAdversary, { campaignId, encounterId, source: { kind: "srd", adversaryId: "bear" }, count: 1, summoned: false, idempotencyKey: key() });
  await gm.mutation(api.sessions.start, { campaignId, idempotencyKey: key() });
  await gm.mutation(api.encounters.start, { campaignId, encounterId });
  const instanceId = instanceIds[0]!;
  const tokens = await t.run(async (ctx) => {
    await ctx.db.patch("combatMaps", mapId, { live: true });
    const token = { campaignId, mapId, size: 1, light: "none" as const, revealedTo: [] };
    const ash = await ctx.db.insert("combatTokens", { ...token, ref: { kind: "pc", characterId: characterA }, side: "pc", x: 5, y: 10, face: 0 });
    const enemy = await ctx.db.insert("combatTokens", { ...token, ref: { kind: "adversary", adversaryId: instanceId }, side: "enemy", x: 6, y: 10, face: Math.PI });
    return { ash, enemy };
  });

  // Each entry is played once, so feeds and results have rows; then prompts are left open.
  const who = { campaignId, characterId: characterA };
  const attack = { modifier: 0, experienceIds: [], advantage: 0, disadvantage: 0, help: 0, options: [] };
  await player.mutation(api.combatFeatures.useFeature, { ...who, featureId: HOPE, targetTokenIds: [], choices: [], idempotencyKey: key() });
  await player.mutation(api.combatFeatures.useFeature, { ...who, featureId: itemFeatureId("premium-bedroll"), targetTokenIds: [], choices: [], idempotencyKey: key() });
  await player.mutation(api.combatCards.useCard, { ...who, mapId, cardId: CARD, targetTokenIds: [tokens.enemy], choices: [], idempotencyKey: key() });
  await player.mutation(api.combatActions.attack, { ...who, mapId, targetTokenIds: [tokens.enemy], slot: "primary", ...attack, idempotencyKey: key() });
  await player.mutation(api.rolls.damageRoll, { ...who, source: { kind: "weapon", slot: "primary" }, modifier: 0, critical: false, options: [], idempotencyKey: key() } as never).catch(() => null);
  // A hit on Ash that waits for an answer (Evasion 1, tried until one lands).
  await edit(() => ({ evasion: 1, hp: 0, stress: 1 }));
  let requestId: string | undefined;
  for (let i = 0; i < 12 && requestId === undefined; i++) {
    const r = await gm.mutation(api.adversaryActions.attack, { campaignId, instanceId, targets: [characterA], idempotencyKey: key() });
    if (r.status === "resolved") requestId = r.targets[0]?.requestId;
  }
  if (requestId === undefined) throw new Error("no attack landed");
  await gm.mutation(api.rests.start, { campaignId, kind: "short", idempotencyKey: key() }).catch(() => null);

  // Out of range now: the card waits for the GM's sanction.
  await t.run((ctx) => ctx.db.patch("combatTokens", tokens.enemy, { x: 15 }));
  const waiting = await player.mutation(api.combatCards.useCard, { ...who, mapId, cardId: CARD, targetTokenIds: [tokens.enemy], choices: [], idempotencyKey: key() });
  if (waiting.status !== "pending") throw new Error(`expected a pending card, got ${waiting.status}`);

  const rows: [TableNames, string][] = [["combatMaps", mapId], ["encounters", encounterId], ["encounterAdversaries", instanceId], ["customAdversaries", customId], ["combatTokens", tokens.ash], ["combatRequests", requestId]];
  for (const [table, id] of rows) w.use(table, id);
  for (const [name, id] of Object.entries({ mapId, encounterId, instanceId, bear: instanceId, customId, requestId, tokenId: tokens.ash, targetTokenId: tokens.enemy })) w.set(name, id);
  return { w, sheet: await sheetOf() };
}

// ---------------------------------------------------------------- the calls

type Answer = { json: string; value: unknown } | { code: string };

function listing(name: string): { area: Area; entry: Entry } | null {
  for (const area of AREAS) {
    const entry = area.entries.find((e) => getFunctionName(e.fn) === name);
    if (entry !== undefined) return { area, entry };
  }
  return null;
}

const holdsUndefined = (v: unknown): boolean => v === undefined || (v !== null && typeof v === "object" && Object.values(v).some(holdsUndefined));

async function ask(w: World, f: PublicFunction, role: Role): Promise<Answer> {
  const listed = listing(f.name);
  const hints = Object.fromEntries(Object.entries(listed?.area.nameHints ?? {}).map(([n, h]) => [n, typeof h === "function" ? (hw: World) => h(hw) ?? "x" : h]));
  const safe: World = { ...w, idOf: async (table) => w.idOf(table).catch(() => "9".repeat(Math.max(4, 32 - table.length)) + table) };
  const given = await Promise.resolve()
    .then(() => listed?.entry.args?.(safe) ?? {})
    .catch(() => ({}));
  const args = { ...(await synthArgs(f.fn.exportArgs(), safe, { ...NAME_HINTS, ...hints })), ...Object.fromEntries(Object.entries(given).filter(([, v]) => !holdsUndefined(v))), ...ARGS[f.name] };
  try {
    const value: unknown = await w.as(role).query(makeFunctionReference<"query">(f.name), args);
    return { value, json: JSON.stringify(value) ?? "null" };
  } catch (error) {
    const code = (error as { data?: { code?: unknown } }).data?.code;
    if (typeof code !== "string") throw new Error(`${f.name} as ${role}: ${String(error)}`, { cause: error });
    return { code };
  }
}

/** Every object anywhere in a value. */
function objects(value: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) for (const v of value) objects(v, out);
  else if (value !== null && typeof value === "object") {
    out.push(value as Record<string, unknown>);
    for (const v of Object.values(value)) objects(v, out);
  }
  return out;
}

/** Whether some object has all these numbers under these names. */
const holdsNumbers = (value: unknown, numbers: Record<string, number>): boolean => objects(value).some((o) => Object.entries(numbers).every(([k, n]) => o[k] === n));

describe("homebrew sweep: every public query shows the campaign's version (HB21)", () => {
  let queries: PublicFunction[] = [];
  let sheet: CharacterSheet;
  const answers = new Map<string, Answer>();
  const at = (name: string, role: string) => answers.get(`${name} ${role}`)!;

  beforeAll(async () => {
    queries = (await publicFunctions()).filter((f) => f.kind === "query");
    const made = await setup();
    sheet = made.sheet;
    for (const f of queries) for (const role of ["gm", "player"] as const) answers.set(`${f.name} ${role}`, await ask(made.w, f, role));
  }, 240_000);

  it("reaches every query: a refusal is one the list explains", () => {
    expect(queries.length).toBeGreaterThan(150);
    const refused = queries.flatMap((f) => {
      const gm = at(f.name, "gm");
      return "code" in gm && !(f.name in REFUSED) ? [`${f.name}: ${gm.code}`] : [];
    });
    expect(refused).toEqual([]);
    // The list holds only real refusals.
    expect(Object.keys(REFUSED).filter((n) => !queries.some((f) => f.name === n) || !("code" in at(n, "gm")))).toEqual([]);
  });

  it("the reads known to show an entry show the campaign's version (control)", () => {
    const missing = Object.entries(SHOWS).flatMap(([type, by]) =>
      (["gm", "player"] as const).flatMap((role) =>
        (by[role] ?? []).flatMap((name) => {
          const a = at(name, role);
          return "json" in a && OWN[type]!.test(a.json) ? [] : [`${type}: ${name} as ${role}`];
        }),
      ),
    );
    expect(missing).toEqual([]);
  });

  it("no answer holds an original's name or words", () => {
    const found = [...answers].flatMap(([call, a]) =>
      "code" in a ? [] : Object.entries(BOOK).flatMap(([type, canaries]) => canaries.flatMap((c) => (c.test(a.json) ? [`${call}: ${type} ${c.source} in ${a.json.slice(Math.max(0, a.json.search(c) - 80), a.json.search(c) + 60)}`] : []))),
    );
    expect(found).toEqual([]);
  });

  it("no answer holds an original's numbers, alone or worked into the sheet's", () => {
    const scope = { hopeAndFear: true, ikonis: false, overlay: NO_HOMEBREW };
    const book = { ...derivedThresholds(sheet, scope), armorScore: derivedDefense(sheet, [], scope).armorScore };
    const wrong: [string, Record<string, number>][] = [
      ["armor thresholds", { major: 7, severe: 15 }],
      ["Ash's thresholds", { major: book.major, severe: book.severe }],
      ["Ash's Armor Score", { armorScore: book.armorScore }],
      ["Ash's Armor Slots", { armorMax: book.armorScore }],
      ["adversary Difficulty and HP", { difficulty: BEAR.difficulty, hpMax: BEAR.hp }],
      ["adversary thresholds", { major: BEAR.thresholds.major!, severe: BEAR.thresholds.severe! }],
      ["adversary HP and Stress", { hpMax: BEAR.hp, stressMax: BEAR.stress! }],
    ];
    const found = [...answers].flatMap(([call, a]) => ("code" in a ? [] : wrong.flatMap(([what, numbers]) => (holdsNumbers(a.value, numbers) ? [`${call}: ${what}`] : []))));
    expect(found).toEqual([]);
  });

  it("a player never gets the adversary's block (no words, attack, feature or number of it), and its name only where play shows one", () => {
    const found = queries.flatMap((f) => {
      const a = at(f.name, "player");
      if ("code" in a) return [];
      if (OWN.adversary!.test(a.json) && !NAMED_TO_PLAYERS.includes(f.name)) return [`${f.name}: its name`];
      const numbers = holdsNumbers(a.value, { difficulty: STATS.difficulty }) || holdsNumbers(a.value, { major: STATS.major, severe: STATS.severe }) || holdsNumbers(a.value, { hpMax: STATS.hpMax, stressMax: STATS.stressMax });
      return [...BLOCK_WORDS.filter((c) => c.test(a.json)).map((c) => `${f.name}: ${c.source}`), ...(numbers ? [`${f.name}: numbers`] : [])];
    });
    expect(found).toEqual([]);
  });
});

describe("homebrew at a rest and at a session's start (HB21)", { timeout: 60_000 }, () => {
  const n = (value: number) => ({ kind: "fixed", value });
  const calm = [{ kind: "clear", to: "self", track: "stress", amount: n(1) }];

  async function world() {
    const w = await buildWorld();
    const { t, campaignId, characterA } = w;
    const gm = w.as("gm");
    await t.run((ctx) => ctx.db.insert("featureSwitches", { key: "homebrew", mode: "everyone", changedAt: 1, changedBy: w.users.appOwner }));
    const seed = (table: "homebrewCards" | "homebrewFeatures", count: "cards" | "features", row: Record<string, unknown>) =>
      t.run(async (ctx) => {
        await ctx.db.insert(table, { campaignId, mode: "beside", text: "Words.", schemaVersion: 1, version: 1, createdAt: 1, updatedAt: 1, ...row, effects: JSON.stringify(row.effects) } as never);
        const counts = (await ctx.db.get("campaigns", campaignId))!.homebrewCounts ?? { cards: 0, features: 0, items: 0, adversaries: 0 };
        await ctx.db.patch("campaigns", campaignId, { homebrewCounts: { ...counts, [count]: counts[count] + 1 } });
      });
    const card = (rowKey: string, name: string, uses: object[]) => seed("homebrewCards", "cards", { key: rowKey, name, domain: "arcana", level: 1, type: "spell", recallCost: 0, effects: { cardId: `hb-${rowKey}`, uses } });
    const feature = (rowKey: string, name: string, uses: object[]) => seed("homebrewFeatures", "features", { key: rowKey, source: "class", name, effects: { uses } });
    const sheet = () => t.run(async (ctx) => readSheet((await ctx.db.get("characters", characterA))!.sheet));
    const edit = (patch: Partial<CharacterSheet>) => t.run(async (ctx) => saveSheet(ctx, characterA, { ...readSheet((await ctx.db.get("characters", characterA))!.sheet), ...patch }));
    return { w, t, gm, campaignId, characterA, card, feature, sheet, edit };
  }

  it("a rest runs the timing use of a new card", async () => {
    const x = await world();
    await x.card("dusk", "Dusk", [{ id: "main", name: "Dusk", activation: { kind: "auto", trigger: { kind: "timing", at: "afterRest" } }, steps: calm }]);
    await x.edit({ stress: 4, domainCards: { owned: ["hb-dusk"], loadout: ["hb-dusk"] } });
    const { restId } = await x.gm.mutation(api.rests.start, { campaignId: x.campaignId, kind: "short", idempotencyKey: key() });
    await x.gm.mutation(api.rests.finish, { campaignId: x.campaignId, restId, idempotencyKey: key() });
    expect((await x.sheet()).stress).toBe(3);
  });

  it("a session-start use that waits is offered as an action in the drawer and the hand; one that runs by itself is not (HB22)", async () => {
    const x = await world();
    const atStart = (over: object = {}) => [{ id: "main", name: "Dawn", activation: { kind: "auto", trigger: { kind: "timing", at: "sessionStart" } }, steps: calm, ...over }];
    const cost = { costs: [{ kind: "hope", amount: n(1) }] };
    await x.card("price", "Price", atStart(cost));
    await x.card("free", "Free", atStart());
    await x.feature("toll", "Toll", atStart(cost));
    await x.feature("gift", "Gift", atStart());
    await x.edit({ domainCards: { owned: ["hb-price", "hb-free"], loadout: ["hb-price", "hb-free"] }, homebrewFeatures: ["class:homebrew:toll", "class:homebrew:gift"] });
    const who = { campaignId: x.campaignId, characterId: x.characterA };
    const hand = await x.w.as("player").query(api.combatCardsReads.hand, who);
    const drawer = await x.w.as("player").query(api.combatFeaturesReads.drawer, who);
    const activation = (uses: readonly { activation: string }[] | undefined) => uses?.map((u) => u.activation);
    expect(["hb-price", "hb-free"].map((id) => activation(hand.loadout.find((c) => c.cardId === id)?.uses))).toEqual([["action"], ["auto"]]);
    expect(["toll", "gift"].map((k) => activation(drawer.features.find((f) => f.featureId === `class:homebrew:${k}`)?.uses))).toEqual([["action"], ["auto"]]);
  });

  it("an attack held for a before-roll answer lists a new feature's answer to its player", async () => {
    const x = await world();
    await x.feature("ward", "Ward", [{ id: "main", name: "Ward", activation: { kind: "reaction", trigger: { kind: "whenAttacked", stage: "targeted" } }, steps: calm }]);
    await x.edit({ stress: 2, homebrewFeatures: ["class:homebrew:ward"] });
    const { campaignId, characterA } = x;
    const { encounterId } = await x.gm.mutation(api.encounters.create, { campaignId, name: "Den", idempotencyKey: key() });
    const { instanceIds } = await x.gm.mutation(api.encounters.addAdversary, { campaignId, encounterId, source: { kind: "srd", adversaryId: "bear" }, count: 1, summoned: false, idempotencyKey: key() });
    await x.gm.mutation(api.encounters.start, { campaignId, encounterId });
    const res = await x.gm.mutation(api.adversaryActions.attack, { campaignId, instanceId: instanceIds[0]!, targets: [characterA], idempotencyKey: key() });
    expect(res.status === "resolved" ? res.held : undefined).toBeDefined();
    const [held] = await x.w.as("player").query(api.adversaryActionsReads.pending, { campaignId, characterId: characterA });
    expect(held).toMatchObject({ preRoll: true, features: [{ featureId: "class:homebrew:ward", name: "Ward" }] });
  });
});
