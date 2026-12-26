import { MENTION_TOKEN_RE } from "../../../src/lib/domain/notes/mentions";
import { featureId } from "../../../src/lib/domain/feature-effects/ids";
import { owned } from "../../../src/lib/domain/feature-effects/owned";
import { getPublishedFrame } from "../../../src/lib/frames/index";
import { NO_HOMEBREW, type HomebrewOverlay } from "../../../src/lib/homebrew/overlay";
import { resolveCard } from "../../../src/lib/homebrew/resolve/card";
import { resolveFeature } from "../../../src/lib/homebrew/resolve/feature";
import type { HomebrewArmorRow, HomebrewCardRow, HomebrewFeatureRow, HomebrewLootRow, HomebrewWeaponRow } from "../../../src/lib/homebrew/types";
import { fitHomebrew, type PromptHomebrew } from "../../../src/lib/lorekeeper/prompt";
import { getAncestry, getArmor, getClass, getCommunity, getSubclass, getTransformation, getWeapon } from "../../../src/lib/srd/index";
import { LOOT } from "../../../src/lib/srd/loot";
import type { Armor, DomainCard, Weapon } from "../../../src/lib/srd/types";
import type { CharacterSheet } from "../../../src/lib/validation/characters";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { partyOf, readSheet } from "../characterSheet";
import { contentOf } from "../homebrew";
import { pageAccess } from "../notes";
import { atLeast, permissionFor } from "../permissions";
import { BOOK_KEY_HOUSE_RULES, LOREKEEPER_LIMITS } from "../validators/lorekeeper";

/**
 * The campaign context a question may use (Q4, analysis 5.4): the frame, the asker's own characters, the party's
 * classes, the table rulings and (when the GM switched the house-rules book on, Q7) GM pages shared with everyone.
 * Never GM-only data, for anyone, the GM included.
 *
 * This module reads only: the campaign's characters (`partyOf`), the table rulings, the house-rules book switch
 * (`lorekeeperBooks` / `lorekeeperLibrary`), the GM's journal pages with visibility `everyone`, each checked with
 * `pageAccess` as the asker, and the campaign's homebrew cards, features and items (`contentOf`, plan homebrew HB20;
 * never the adversaries it also holds). It never reads codex entries, encounters, custom adversaries, countdowns,
 * session prep, Fear or any other journal; tests/convex/lorekeeper-context.test.ts reads this file's imports and table reads to
 * keep it that way, and seeds canary strings in all of them.
 */

export type ContextFrame = { id: string; name: string };

/** One of the asker's characters (permissionFor >= edit). */
export type ContextCharacter = {
  name: string;
  className: string;
  subclass: string;
  level: number;
  /** Ancestry and community names. */
  heritage: string[];
  domainCards: string[];
  features: string[];
};

/** A party member's class line, visible to every member on the Party page. */
export type ContextPartyMember = { className: string; subclass: string };

/** A pinned table ruling; `id` is the lorekeeperRulings id (passed through to ruling quotes). */
export type ContextRuling = { id?: string; title: string; text: string };

/** A GM journal page with visibility 'everyone' (Q7), read as the asker. */
export type ContextHouseRule = { title: string; text: string };

export type LorekeeperContext = {
  frame: ContextFrame;
  characters: ContextCharacter[];
  party: ContextPartyMember[];
  rulings: ContextRuling[];
  houseRules: ContextHouseRule[];
  /** Plan homebrew HB20: the homebrew entries for this question, capped; absent when there are none. */
  homebrew?: PromptHomebrew[];
};

/** The context of `user`'s question in `campaign`, with only what `user` may see. `question` picks the homebrew it names. */
export type BuildContext = (ctx: QueryCtx, user: Doc<"users">, campaign: Doc<"campaigns">, question?: string) => Promise<LorekeeperContext>;

/** Caps on what the context carries (the prompt's size, analysis 8). */
export const CONTEXT_LIMITS = {
  /** House-rule pages per question. */
  houseRulePages: 10,
  /** Characters of one house-rule page's text. */
  houseRulePageChars: 4000,
  /** Characters of all house-rule pages together. */
  houseRuleChars: 12000,
  /** Names in one character's feature or domain-card list. */
  namesPerList: 40,
} as const;

/** Characters whose sheets count (dead and retired ones are out of play). */
const IN_PLAY: ReadonlySet<Doc<"characters">["status"]> = new Set(["active", "away"]);

/** The campaign's frame id and name. */
export function contextFrame(campaign: Doc<"campaigns">): ContextFrame {
  return { id: campaign.frameId, name: getPublishedFrame(campaign.frameId)?.name ?? "Custom frame" };
}

/** A sheet, or null when it does not read (CHARACTER_CORRUPT); anything else is a bug and throws. */
function sheetOf(character: Doc<"characters">): CharacterSheet | null {
  try {
    return readSheet(character.sheet);
  } catch (error) {
    if ((error as { data?: { code?: unknown } }).data?.code === "CHARACTER_CORRUPT") return null;
    throw error;
  }
}

function classLine(sheet: CharacterSheet): ContextPartyMember {
  return {
    className: getClass(sheet.classId)?.name ?? sheet.classId,
    subclass: getSubclass(sheet.subclassId)?.name ?? sheet.subclassId,
  };
}

function unique(names: (string | undefined)[]): string[] {
  return [...new Set(names.filter((n): n is string => typeof n === "string" && n.length > 0))].slice(0, CONTEXT_LIMITS.namesPerList);
}

/** Ancestry (and transformation) and community names. */
function heritageOf(sheet: CharacterSheet): string[] {
  const a = sheet.ancestry;
  const ancestry =
    a.kind === "single"
      ? [getAncestry(a.id)?.name]
      : a.kind === "mixed"
        ? [a.name || undefined, getAncestry(a.first)?.name, getAncestry(a.second)?.name]
        : [getAncestry(a.form)?.name];
  const transformation = sheet.transformationId === undefined ? undefined : getTransformation(sheet.transformationId)?.name;
  return unique([...ancestry, transformation, getCommunity(sheet.communityId)?.name]);
}

/** A homebrew name in the asker's character line. */
const marked = (name: string) => `${name} (homebrew)`;

/**
 * The names of the features the character has now: class, subclass up to its rank, heritage, multiclass, and the ones
 * the GM gave (plan homebrew HB12). A replaced feature has the campaign's name.
 */
function featuresOf(sheet: CharacterSheet, overlay: HomebrewOverlay): string[] {
  const nameOf = (source: "hope" | "class" | "subclass" | "ancestry" | "community", owner: string, name: string | undefined) => {
    if (name === undefined) return undefined;
    const id = source === "hope" ? featureId("hope", owner) : featureId(source, owner, name);
    // One a given feature took the place of (HB12b) is not theirs now.
    if (sheet.homebrewReplaces?.some((p) => p.replaced === id && sheet.homebrewFeatures?.includes(p.given) && overlay.features.has(p.given))) return undefined;
    const row = overlay.features.get(id);
    return row === undefined ? name : marked(row.name);
  };
  const cls = getClass(sheet.classId);
  const sub = getSubclass(sheet.subclassId);
  const rank = sheet.subclassRank;
  const subFeatures = sub
    ? [...sub.foundation, ...(rank !== "foundation" ? sub.specialization : []), ...(rank === "mastery" ? sub.mastery : [])]
    : [];
  const a = sheet.ancestry;
  const ancestryFeatures =
    a.kind === "single"
      ? (getAncestry(a.id)?.features ?? []).map((f) => nameOf("ancestry", a.id, f.name))
      : a.kind === "mixed"
        ? [nameOf("ancestry", a.first, getAncestry(a.first)?.features[0]?.name), nameOf("ancestry", a.second, getAncestry(a.second)?.features[1]?.name)]
        : [nameOf("ancestry", a.form, a.feature)];
  const transformation = sheet.transformationId === undefined ? [] : (getTransformation(sheet.transformationId)?.features ?? []);
  const multi = sheet.multiclass;
  const multiFeatures = multi
    ? [
        `Multiclass: ${getClass(multi.classId)?.name ?? multi.classId}`,
        ...(getClass(multi.classId)?.classFeatures ?? []).map((f) => nameOf("class", multi.classId, f.name)),
        ...(getSubclass(multi.subclassId)?.foundation ?? []).map((f) => nameOf("subclass", multi.subclassId, f.name)),
      ]
    : [];
  return unique([
    nameOf("hope", sheet.classId, cls?.hopeFeature.name),
    ...(cls?.classFeatures ?? []).map((f) => nameOf("class", sheet.classId, f.name)),
    ...subFeatures.map((f) => nameOf("subclass", sheet.subclassId, f.name)),
    ...ancestryFeatures,
    nameOf("community", sheet.communityId, getCommunity(sheet.communityId)?.feature.name),
    ...transformation.map((f) => f.name),
    ...multiFeatures,
    ...(sheet.homebrewFeatures ?? []).map((id) => {
      const row = overlay.features.get(id);
      return row === undefined ? undefined : marked(row.name);
    }),
  ]);
}

function characterOf(sheet: CharacterSheet, overlay: HomebrewOverlay): ContextCharacter {
  const line = classLine(sheet);
  return {
    name: sheet.name,
    className: line.className,
    subclass: line.subclass,
    level: sheet.level,
    heritage: heritageOf(sheet),
    domainCards: unique(
      [...sheet.domainCards.loadout, ...sheet.domainCards.owned].map((id) => {
        const card = resolveCard(overlay, id);
        return card?.homebrew === undefined ? card?.name : marked(card.name);
      }),
    ),
    features: featuresOf(sheet, overlay),
  };
}

/**
 * The asker's characters and the party's class lines, from one bounded read of the campaign's characters. A
 * character is the asker's when they own it and `permissionFor` gives them edit on it, so the GM (who edits every
 * sheet) gets only the characters they own, never a player's sheet (Q4).
 */
async function charactersAndParty(ctx: QueryCtx, user: Doc<"users">, campaign: Doc<"campaigns">, overlay: HomebrewOverlay) {
  /** The sheets of `characters` (plan homebrew HB20: what the asker holds). */
  const sheets: CharacterSheet[] = [];
  const characters: ContextCharacter[] = [];
  const party: ContextPartyMember[] = [];
  for (const character of await partyOf(ctx, campaign._id)) {
    if (!IN_PLAY.has(character.status)) continue;
    const sheet = sheetOf(character);
    if (sheet === null) continue;
    party.push(classLine(sheet));
    if (character.ownerId !== user._id) continue;
    if (!atLeast(await permissionFor(ctx, user, { type: "character", campaign, character }, "edit"), "edit")) continue;
    characters.push(characterOf(sheet, overlay));
    sheets.push(sheet);
  }
  return { characters, party, sheets };
}

// ---------------------------------------------------------------- homebrew (plan homebrew HB20)

/**
 * Which homebrew a question may use, the same for every asker, the GM included, because a conversation is public to the
 * campaign by default (docs/tasks/TASK-HB20.md "Secrecy"):
 * - what the asker's own characters hold: cards, features (replaced or given), equipped weapons and armor, carried loot;
 * - what the question names, among the entries every member meets in the app's pickers and sheets: live cards, weapons,
 *   armor and loot, and live features that replace a book feature.
 * An archived entry, or a beside feature the GM gave to somebody else or to nobody, is never named: no screen shows it to
 * this asker. Homebrew adversaries are never read here.
 */
type HomebrewEntry =
  | { kind: "card"; row: HomebrewCardRow }
  | { kind: "feature"; row: HomebrewFeatureRow }
  | { kind: "weapon"; row: HomebrewWeaponRow }
  | { kind: "armor"; row: HomebrewArmorRow }
  | { kind: "loot"; row: HomebrewLootRow };

const cardFacts = (c: Pick<DomainCard, "level" | "domain" | "type" | "recallCost">) => `level ${c.level} ${c.domain} ${c.type}, Recall Cost ${c.recallCost}`;
const weaponFacts = (w: Pick<Weapon, "tier" | "category" | "slot" | "trait" | "range" | "damage" | "burden">) =>
  `Tier ${w.tier} ${w.category} ${w.slot} weapon, trait ${w.trait}, range ${w.range}, damage ${w.damage}, ${w.burden}`;
const armorFacts = (a: Pick<Armor, "tier" | "baseThresholds" | "baseScore">) =>
  `Tier ${a.tier} armor, base thresholds ${a.baseThresholds.major} / ${a.baseThresholds.severe}, base Armor Score ${a.baseScore}`;
const featureLine = (f: { name: string; text: string } | null) => (f === null ? "No feature." : `${f.name}: ${f.text}`);

function promptEntry({ kind, row }: HomebrewEntry, named: boolean): PromptHomebrew {
  const base = { name: row.name, mode: row.mode, named };
  const from = row.basedOn;
  if (kind === "card") {
    const book = from === undefined ? undefined : resolveCard(NO_HOMEBREW, from);
    return { ...base, kind: "domain card", facts: cardFacts(row), text: row.text, ...(book ? { original: { name: book.name, facts: cardFacts(book), text: book.text } } : {}) };
  }
  if (kind === "feature") {
    const book = from === undefined ? undefined : resolveFeature(NO_HOMEBREW, from);
    return { ...base, kind: `${row.source === "hope" ? "Hope" : row.source} feature`, facts: "", text: row.text, ...(book ? { original: { name: book.name, facts: "", text: book.text } } : {}) };
  }
  if (kind === "weapon") {
    const book = from === undefined ? undefined : getWeapon(from);
    return { ...base, kind: "weapon", facts: weaponFacts(row), text: featureLine(row.feature), ...(book ? { original: { name: book.name, facts: weaponFacts(book), text: featureLine(book.feature) } } : {}) };
  }
  if (kind === "armor") {
    const book = from === undefined ? undefined : getArmor(from);
    return { ...base, kind: "armor", facts: armorFacts(row), text: featureLine(row.feature), ...(book ? { original: { name: book.name, facts: armorFacts(book), text: featureLine(book.feature) } } : {}) };
  }
  const book = from === undefined ? undefined : LOOT.find((l) => l.id === from);
  return { ...base, kind: row.lootKind === "consumable" ? "consumable" : "loot item", facts: "", text: row.text, ...(book ? { original: { name: book.name, facts: "", text: book.text } } : {}) };
}

/** Lower-case words with single spaces around them, accents and apostrophes dropped: " wolf s bane " never splits a word. */
function spaced(s: string): string {
  const words = s
    .normalize("NFKD")
    .replace(/\p{M}|['’]/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu);
  return ` ${(words ?? []).join(" ")} `;
}

/** Names shorter than this never count as named in a question. */
const NAME_MIN = 3;

/** Whether `question` (as `spaced`) holds `name` as whole words (a plural "s" allowed). */
function names(question: string, name: string): boolean {
  const n = spaced(name).trim();
  return n.length >= NAME_MIN && (question.includes(` ${n} `) || question.includes(` ${n}s `));
}

/** The homebrew entries of one sheet: cards, features, equipped weapons and armor, carried loot. */
function heldBy(sheet: CharacterSheet, overlay: HomebrewOverlay): HomebrewEntry[] {
  const { cards, features, weapons, armor, loot } = overlay;
  const out: HomebrewEntry[] = [];
  for (const id of [...sheet.domainCards.loadout, ...sheet.domainCards.owned]) {
    const row = cards.get(id);
    if (row) out.push({ kind: "card", row });
  }
  for (const held of owned(sheet, { overlay })) {
    const row = features.get(held.featureId);
    if (row) out.push({ kind: "feature", row });
  }
  for (const id of [sheet.primaryWeaponId, sheet.secondaryWeaponId]) {
    const row = id ? weapons.get(id) : undefined;
    if (row) out.push({ kind: "weapon", row });
  }
  const worn = sheet.armorId ? armor.get(sheet.armorId) : undefined;
  if (worn) out.push({ kind: "armor", row: worn });
  for (const line of sheet.inventory) {
    const row = line.ref === undefined ? undefined : loot.get(line.ref);
    if (row) out.push({ kind: "loot", row });
  }
  return out;
}

/** The entries any member may ask about by name (see HomebrewEntry). */
function askable({ cards, features, weapons, armor, loot }: HomebrewOverlay): HomebrewEntry[] {
  const all: HomebrewEntry[] = [
    ...[...cards.values()].map((row) => ({ kind: "card" as const, row })),
    ...[...features.values()].filter((row) => row.mode === "replace").map((row) => ({ kind: "feature" as const, row })),
    ...[...weapons.values()].map((row) => ({ kind: "weapon" as const, row })),
    ...[...armor.values()].map((row) => ({ kind: "armor" as const, row })),
    ...[...loot.values()].map((row) => ({ kind: "loot" as const, row })),
  ];
  return all.filter((e) => e.row.archivedAt === undefined);
}

/**
 * The homebrew entries for `question`, within HOMEBREW_PROMPT_LIMITS: the ones it names (a replacing copy also by the
 * book's name), the longest name first, then the ones the asker's characters hold.
 */
function homebrewOf(overlay: HomebrewOverlay, sheets: readonly CharacterSheet[], question: string): PromptHomebrew[] {
  const asked = spaced(question);
  const held = sheets.flatMap((sheet) => heldBy(sheet, overlay));
  const seen = new Set<object>();
  const named: PromptHomebrew[] = [];
  const rest: PromptHomebrew[] = [];
  for (const entry of [...held, ...askable(overlay)]) {
    // A row answers to two ids (its own and its original's), and two characters may hold it: once is enough.
    if (seen.has(entry.row)) continue;
    seen.add(entry.row);
    const prompt = promptEntry(entry, false);
    if (names(asked, prompt.name) || (prompt.mode === "replace" && prompt.original !== undefined && names(asked, prompt.original.name))) named.push({ ...prompt, named: true });
    else if (held.includes(entry)) rest.push(prompt);
  }
  named.sort((a, b) => b.name.length - a.name.length);
  return fitHomebrew([...named, ...rest]);
}

/** The newest table rulings (all members read them). */
async function rulingsOf(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<ContextRuling[]> {
  const rows = await ctx.db
    .query("lorekeeperRulings")
    .withIndex("by_campaign_pinned", (q) => q.eq("campaignId", campaign._id))
    .order("desc")
    .take(LOREKEEPER_LIMITS.rulingsPerCampaign);
  return rows.map((r) => ({ id: r._id, title: r.title, text: r.text }));
}

/** Whether the GM switched the house-rules book on for the campaign (no switch row = off, Q7). */
async function houseRulesEnabled(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<boolean> {
  const book = await ctx.db
    .query("lorekeeperBooks")
    .withIndex("by_key", (q) => q.eq("key", BOOK_KEY_HOUSE_RULES))
    .unique();
  if (book === null) return false;
  const row = await ctx.db
    .query("lorekeeperLibrary")
    .withIndex("by_campaign_book", (q) => q.eq("campaignId", campaign._id).eq("bookId", book._id))
    .unique();
  return row?.enabled === true;
}

/**
 * Entry text for the prompt. Mention tokens become a neutral word: a token carries a Codex entry's name, and a GM may
 * mention a hidden entry, which the prompt must never name (Q4).
 */
function plainText(text: string): string {
  return text.replace(MENTION_TOKEN_RE, "(a codex entry)");
}

/**
 * The GM's journal pages with visibility 'everyone' that `pageAccess` lets the asker read (Q7), with their entries'
 * text, capped. Only the GM's journal is read (journals.by_campaign_user with the GM's id); every other journal, and
 * every page of another visibility, is never touched.
 */
async function houseRulesOf(ctx: QueryCtx, user: Doc<"users">, campaign: Doc<"campaigns">): Promise<ContextHouseRule[]> {
  if (!(await houseRulesEnabled(ctx, campaign))) return [];
  const journals = await ctx.db
    .query("journals")
    // Identity: house rules live in the GM journal, the creator's (a co-GM's journal is a member journal).
    .withIndex("by_campaign_user", (q) => q.eq("campaignId", campaign._id).eq("userId", campaign.ownerId))
    .take(5);
  const notesCtx = Object.assign({}, ctx, { user, campaign });
  const out: ContextHouseRule[] = [];
  let total = 0;
  for (const journal of journals) {
    if (journal.characterId !== undefined) continue;
    const pages = await ctx.db
      .query("journalPages")
      .withIndex("by_journal_binned", (q) => q.eq("journalId", journal._id).eq("binnedAt", undefined))
      .take(200);
    for (const listed of pages) {
      if (out.length >= CONTEXT_LIMITS.houseRulePages || total >= CONTEXT_LIMITS.houseRuleChars) return out;
      if (listed.visibility !== "everyone" || listed.ownerId !== campaign.ownerId) continue;
      let page: Doc<"journalPages">;
      try {
        ({ page } = await pageAccess(notesCtx, listed._id));
      } catch (error) {
        if ((error as { data?: { code?: unknown } }).data?.code === "NOTE_PAGE_NOT_FOUND") continue;
        throw error;
      }
      // pageAccess also admits the page's owner and a binner; only a present 'everyone' page is a house rule.
      if (page.visibility !== "everyone" || page.binnedAt !== undefined) continue;
      const entries = await ctx.db
        .query("journalEntries")
        .withIndex("by_page_order", (q) => q.eq("pageId", page._id))
        .take(300);
      const room = Math.min(CONTEXT_LIMITS.houseRulePageChars, CONTEXT_LIMITS.houseRuleChars - total);
      const text = entries
        .map((e) => `- ${plainText(e.text)}`)
        .join("\n")
        .slice(0, room);
      if (text.length === 0) continue;
      total += text.length;
      out.push({ title: plainText(page.title), text });
    }
  }
  return out;
}

/** The context of `user`'s question in `campaign`, with only what `user` may see (Q4, Q7). */
export const buildContext: BuildContext = async (ctx, user, campaign, question = "") => {
  const overlay = await contentOf(ctx, campaign);
  const { characters, party, sheets } = await charactersAndParty(ctx, user, campaign, overlay);
  const homebrew = homebrewOf(overlay, sheets, question);
  return {
    frame: contextFrame(campaign),
    characters,
    party,
    rulings: await rulingsOf(ctx, campaign),
    houseRules: await houseRulesOf(ctx, user, campaign),
    ...(homebrew.length > 0 ? { homebrew } : {}),
  };
};
