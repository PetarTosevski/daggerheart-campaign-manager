import { MENTION_TOKEN_RE } from "../../../src/lib/domain/notes/mentions";
import type { OwnCharacter, PublicCharacter, SafeContext } from "../../../src/lib/backstory/prompt";
import { getPublishedFrame } from "../../../src/lib/frames/index";
import { TOMES } from "../../../src/lib/frames/tomes";
import { parseDraft, wizardDraftSchema } from "../../../src/lib/party/wizard-draft";
import { getAncestry, getClass, getCommunity, getSubclass } from "../../../src/lib/srd/index";
import type { CharacterSheet } from "../../../src/lib/validation/characters";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { partyOf, readSheet } from "../characterSheet";
import { entriesOfKind, readText, storedEntry } from "../codex";
import { pageAccess } from "../notes";
import type { BackstoryAbout } from "./validators";

/**
 * What the talker, the model whose words the player reads, may know (plan backstory-assistant, BS1). Everything here is
 * shown to the asking player somewhere in the app: the frame's pitch and the tome's overview, GM pages shared with
 * everyone, the player text of codex entries the party knows, the player's own character or wizard draft, and the
 * other characters' public details. The GM as the asker gets no more than a player would.
 *
 * The rest of the tome and everything else for GMs is the checker's, in a module of its own that this one must not
 * import; tests/convex/backstory-context.test.ts reads this file's imports, tables and fields to keep it that way.
 */

/** Caps on what the context carries, in characters unless named otherwise. */
export const SAFE_LIMITS = {
  /** The pitch, and the overview, of the frame. */
  frameText: 12_000,
  /** Shared GM pages, their text each and together. */
  pages: 10,
  pageChars: 4000,
  pagesChars: 12_000,
  /** Known codex entries, their text each and together. */
  entries: 60,
  entryChars: 800,
  entriesChars: 12_000,
  /** One background or connection answer. */
  answer: 1000,
  /** A name, an experience and other single lines. */
  line: 200,
  party: 12,
} as const;

/** Mention tokens become a neutral word: a token carries an entry's name, and the GM may mention a hidden entry. */
function withoutMentions(text: string): string {
  return text.replace(MENTION_TOKEN_RE, "(a codex entry)");
}

/** The paragraphs that fit in `max` characters; the one that crosses it is cut. */
function fitParagraphs(paragraphs: readonly string[], max: number): string[] {
  const out: string[] = [];
  let left = max;
  for (const p of paragraphs) {
    if (left <= 0) break;
    const text = p.trim().slice(0, left);
    if (text === "") continue;
    out.push(text);
    left -= text.length;
  }
  return out;
}

function frameOf(campaign: Doc<"campaigns">): SafeContext["frame"] {
  const published = getPublishedFrame(campaign.frameId);
  const pitch = published ? published.pitch : [campaign.custom?.pitch ?? ""];
  const overview = published ? TOMES[published.id].overview.paragraphs : [campaign.tome?.overview ?? ""];
  return {
    name: published?.name ?? "Custom frame",
    tagline: published?.tagline ?? "",
    pitch: fitParagraphs(pitch, SAFE_LIMITS.frameText),
    overview: fitParagraphs(overview, SAFE_LIMITS.frameText),
  };
}

/** The GM's journal pages with visibility 'everyone' that `pageAccess` lets the asker read, with their entries' text. */
async function sharedPages(ctx: QueryCtx, user: Doc<"users">, campaign: Doc<"campaigns">): Promise<SafeContext["pages"]> {
  const journals = await ctx.db
    .query("journals")
    // Identity: the GM journal is the creator's (a co-GM's journal is a member journal), as in the Lorekeeper.
    .withIndex("by_campaign_user", (q) => q.eq("campaignId", campaign._id).eq("userId", campaign.ownerId))
    .take(5);
  const notesCtx = Object.assign({}, ctx, { user, campaign });
  const out: SafeContext["pages"] = [];
  let left: number = SAFE_LIMITS.pagesChars;
  for (const journal of journals) {
    if (journal.characterId !== undefined) continue;
    const pages = await ctx.db
      .query("journalPages")
      .withIndex("by_journal_binned", (q) => q.eq("journalId", journal._id).eq("binnedAt", undefined))
      .take(200);
    for (const listed of pages) {
      if (out.length >= SAFE_LIMITS.pages || left <= 0) return out;
      if (listed.visibility !== "everyone" || listed.ownerId !== campaign.ownerId) continue;
      let page: Doc<"journalPages">;
      try {
        ({ page } = await pageAccess(notesCtx, listed._id));
      } catch (error) {
        if ((error as { data?: { code?: unknown } }).data?.code === "NOTE_PAGE_NOT_FOUND") continue;
        throw error;
      }
      if (page.visibility !== "everyone" || page.binnedAt !== undefined) continue;
      const entries = await ctx.db
        .query("journalEntries")
        .withIndex("by_page_order", (q) => q.eq("pageId", page._id))
        .take(300);
      const text = entries
        .map((e) => `- ${withoutMentions(e.text)}`)
        .join("\n")
        .slice(0, Math.min(SAFE_LIMITS.pageChars, left));
      if (text === "") continue;
      left -= text.length;
      out.push({ title: withoutMentions(page.title), text });
    }
  }
  return out;
}

/** Codex entries marked known: the name and the text written for players, nothing else of the entry. */
async function knownEntries(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<SafeContext["codex"]> {
  const out: SafeContext["codex"] = [];
  let left: number = SAFE_LIMITS.entriesChars;
  for (const kind of ["character", "location"] as const) {
    for (const row of await entriesOfKind(ctx, campaign._id, kind)) {
      if (out.length >= SAFE_LIMITS.entries || left <= 0) return out;
      const { summary } = storedEntry(row.data);
      if (!summary.known || summary.name.trim() === "") continue;
      const { pdesc } = await readText(ctx, row);
      const text = withoutMentions(pdesc).trim().slice(0, Math.min(SAFE_LIMITS.entryChars, left));
      left -= text.length + summary.name.length;
      out.push({ kind, name: summary.name, text });
    }
  }
  return out;
}

const cut = (s: string | undefined) => (s ?? "").trim().slice(0, SAFE_LIMITS.line);

/** The questions with their answers by position; `questions` are the class's own. */
function answered(questions: readonly string[], given: readonly string[]): OwnCharacter["background"] {
  return questions.map((question, i) => ({ question, answer: (given[i] ?? "").trim().slice(0, SAFE_LIMITS.answer) }));
}

const ancestryName = (id: string) => getAncestry(id)?.name ?? "";
const mixedName = (name: string, first: string, second: string) => cut(name) || [ancestryName(first), ancestryName(second)].filter(Boolean).join(" / ");

function publicOf(sheet: CharacterSheet): PublicCharacter {
  const a = sheet.ancestry;
  return {
    name: cut(sheet.name),
    className: getClass(sheet.classId)?.name ?? "",
    subclass: getSubclass(sheet.subclassId)?.name ?? "",
    ancestry: a.kind === "single" ? ancestryName(a.id) : a.kind === "mixed" ? mixedName(a.name, a.first, a.second) : `Shapeshifter (${ancestryName(a.form)} form)`,
    community: getCommunity(sheet.communityId)?.name ?? "",
  };
}

function ownOf(sheet: CharacterSheet): OwnCharacter {
  const cls = getClass(sheet.classId);
  return {
    ...publicOf(sheet),
    draft: false,
    pronouns: cut(sheet.pronouns),
    experiences: sheet.experiences.map((e) => cut(e.name)).filter(Boolean),
    background: answered(cls?.backgroundQuestions ?? [], sheet.background),
    connections: answered(cls?.connectionQuestions ?? [], sheet.connections),
  };
}

/** The asker's unfinished character in this campaign's wizard, or null. */
async function draftOf(ctx: QueryCtx, user: Doc<"users">, campaign: Doc<"campaigns">): Promise<OwnCharacter | null> {
  const row = await ctx.db
    .query("userDrafts")
    .withIndex("by_user_kind_campaign", (q) => q.eq("userId", user._id).eq("kind", "characterWizard").eq("campaignId", campaign._id))
    .unique();
  const d = row === null ? null : parseDraft({ schemaVersion: row.schemaVersion, data: row.data }, wizardDraftSchema);
  if (d === null) return null;
  const cls = d.classId === null ? undefined : getClass(d.classId);
  const ancestry =
    d.ancestryMode === "mixed"
      ? mixedName(d.mixedName, d.mixedFirst ?? "", d.mixedSecond ?? "")
      : d.ancestryMode === "shapeshifter"
        ? `Shapeshifter${d.shapeForm === null ? "" : ` (${ancestryName(d.shapeForm)} form)`}`
        : ancestryName(d.ancestryId ?? "");
  return {
    draft: true,
    name: cut(d.name),
    pronouns: cut(d.pronouns),
    className: cls?.name ?? "",
    subclass: getSubclass(d.subclassId ?? "")?.name ?? "",
    ancestry,
    community: getCommunity(d.communityId ?? "")?.name ?? "",
    experiences: d.experiences.map(cut).filter(Boolean).slice(0, 10),
    background: answered(cls?.backgroundQuestions ?? [], d.background),
    connections: answered(cls?.connectionQuestions ?? [], d.connections),
  };
}

/**
 * The asker's character and every other character in play by its public details. Which character: the conversation's
 * `about` (the wizard draft, or one of the asker's own sheets in play); without it, or when that sheet is gone, their
 * newest character in play, else their wizard draft. Dead and retired characters, and sheets that do not read, are
 * left out. The asker's own other characters are not listed as party members.
 */
async function characters(ctx: QueryCtx, user: Doc<"users">, campaign: Doc<"campaigns">, about: BackstoryAbout | undefined): Promise<Pick<SafeContext, "character" | "party">> {
  const inPlay: { id: Id<"characters">; mine: boolean; active: boolean; at: number; sheet: CharacterSheet }[] = [];
  for (const row of await partyOf(ctx, campaign._id)) {
    if (row.status !== "active" && row.status !== "away") continue;
    try {
      inPlay.push({ id: row._id, mine: row.ownerId === user._id, active: row.status === "active", at: row._creationTime, sheet: readSheet(row.sheet) });
    } catch (error) {
      if ((error as { data?: { code?: unknown } }).data?.code !== "CHARACTER_CORRUPT") throw error;
    }
  }
  const mine = inPlay.filter((c) => c.mine).sort((a, b) => Number(b.active) - Number(a.active) || b.at - a.at);
  const others = inPlay.filter((c) => !c.mine).slice(0, SAFE_LIMITS.party).map((c) => publicOf(c.sheet));
  if (about?.kind === "draft") {
    const draft = await draftOf(ctx, user, campaign);
    if (draft !== null) return { character: draft, party: others };
  }
  const own = (about?.kind === "character" ? mine.find((c) => c.id === about.characterId) : undefined) ?? mine[0];
  return { character: own === undefined ? await draftOf(ctx, user, campaign) : ownOf(own.sheet), party: others };
}

/** What the talker may read for `user` in `campaign`. */
export async function buildSafeContext(ctx: QueryCtx, user: Doc<"users">, campaign: Doc<"campaigns">, about?: BackstoryAbout): Promise<SafeContext> {
  return {
    frame: frameOf(campaign),
    pages: await sharedPages(ctx, user, campaign),
    codex: await knownEntries(ctx, campaign),
    ...(await characters(ctx, user, campaign, about)),
  };
}
