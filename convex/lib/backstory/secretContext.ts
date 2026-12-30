import type { SecretContext } from "../../../src/lib/backstory/checker";
import { toPlainText } from "../../../src/lib/domain/notes/mentions";
import { getPublishedFrame } from "../../../src/lib/frames/index";
import { KEY_FIGURES, TOMES, type KeyFigure } from "../../../src/lib/frames/tomes";
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { entriesOfKind, readText, storedEntry } from "../codex";

/**
 * What ONLY the checker may read (plan backstory-assistant, BS1): the tome past its overview, the GM's journal pages
 * that are not shared with everyone, codex entries the party does not know and the GM notes of every entry. Used by
 * `backstoryRun.prepareCheck` alone. Never import this from anything that builds the talker's request or a public
 * function's answer.
 */

/** Caps on what the checker reads, in characters unless named otherwise. */
export const SECRET_LIMITS = {
  /** The incident, and the mechanics. */
  tomeText: 8000,
  figures: 40,
  /** GM pages, their text each and together (newest first). */
  pages: 20,
  pageChars: 4000,
  pagesChars: 16_000,
  /** Codex entries read, one entry's text or notes, and all together. */
  entries: 200,
  entryChars: 1000,
  entriesChars: 16_000,
} as const;

/** Non-empty paragraphs within `max` characters; the one that crosses it is cut. */
function fit(paragraphs: readonly (string | undefined)[], max: number): string[] {
  const out: string[] = [];
  let left = max;
  for (const p of paragraphs) {
    const text = (p ?? "").trim().slice(0, Math.max(0, left));
    if (text === "") continue;
    out.push(text);
    left -= text.length;
  }
  return out;
}

const figure = (f: KeyFigure) => `${f.name}, ${f.role}${f.line === undefined ? "" : `: ${f.line}`}`;

function tomeOf(campaign: Doc<"campaigns">): Pick<SecretContext, "incident" | "mechanics" | "figures"> {
  const published = getPublishedFrame(campaign.frameId);
  if (!published) {
    return { incident: fit([campaign.tome?.incident], SECRET_LIMITS.tomeText), mechanics: fit([campaign.tome?.mechanics], SECRET_LIMITS.tomeText), figures: [] };
  }
  const { incident, mechanics } = TOMES[published.id];
  const figures = [...incident.figures, ...KEY_FIGURES[published.id]].map(figure);
  return {
    incident: fit([...incident.paragraphs, incident.start, incident.note], SECRET_LIMITS.tomeText),
    mechanics: fit([mechanics.sub, ...(mechanics.intro ?? []), ...mechanics.rules.map((r) => `${r.head}: ${r.text}`), mechanics.note], SECRET_LIMITS.tomeText),
    figures: [...new Set(figures)].slice(0, SECRET_LIMITS.figures),
  };
}

/** The GM's own journal pages that not everyone reads (the creator's journal, as in the safe context), newest first. */
async function privatePages(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<SecretContext["pages"]> {
  const journals = await ctx.db
    .query("journals")
    .withIndex("by_campaign_user", (q) => q.eq("campaignId", campaign._id).eq("userId", campaign.ownerId))
    .take(5);
  const out: SecretContext["pages"] = [];
  let left: number = SECRET_LIMITS.pagesChars;
  for (const journal of journals) {
    if (journal.characterId !== undefined) continue;
    const pages = await ctx.db
      .query("journalPages")
      .withIndex("by_journal_binned", (q) => q.eq("journalId", journal._id).eq("binnedAt", undefined))
      .order("desc")
      .take(200);
    for (const page of pages) {
      if (out.length >= SECRET_LIMITS.pages || left <= 0) return out;
      if (page.visibility === "everyone" || page.ownerId !== campaign.ownerId) continue;
      const entries = await ctx.db
        .query("journalEntries")
        .withIndex("by_page_order", (q) => q.eq("pageId", page._id))
        .take(300);
      const text = entries
        .map((e) => `- ${toPlainText(e.text)}`)
        .join("\n")
        .slice(0, Math.min(SECRET_LIMITS.pageChars, left));
      if (text === "") continue;
      left -= text.length;
      out.push({ title: toPlainText(page.title), text });
    }
  }
  return out;
}

/** Unknown entries with all their text, and known ones that have GM notes (their player text is in the safe context). */
async function codexSecrets(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<SecretContext["codex"]> {
  const out: SecretContext["codex"] = [];
  let left: number = SECRET_LIMITS.entriesChars;
  let read = 0;
  for (const kind of ["character", "location"] as const) {
    for (const row of await entriesOfKind(ctx, campaign._id, kind)) {
      if (read >= SECRET_LIMITS.entries || left <= 0) return out;
      read++;
      const { summary } = storedEntry(row.data);
      const { pdesc, gmn } = await readText(ctx, row);
      const take = (s: string) => {
        const text = toPlainText(s).trim().slice(0, Math.min(SECRET_LIMITS.entryChars, Math.max(0, left)));
        left -= text.length;
        return text;
      };
      const notes = take(gmn);
      const text = summary.known ? "" : take([summary.role, pdesc].filter((s) => s.trim() !== "").join(". "));
      if (notes === "" && (summary.known || (text === "" && summary.name.trim() === ""))) continue;
      left -= summary.name.length;
      out.push({ name: summary.name, known: summary.known, text, notes });
    }
  }
  return out;
}

/** Everything the checker may read beside the safe context. */
export async function buildSecretContext(ctx: QueryCtx, campaign: Doc<"campaigns">): Promise<SecretContext> {
  return { ...tomeOf(campaign), pages: await privatePages(ctx, campaign), codex: await codexSecrets(ctx, campaign) };
}
