import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { buildSafeContext } from "../../convex/lib/backstory/safeContext";
import type { BackstoryAbout } from "../../convex/lib/backstory/validators";
import { formatToken } from "../../src/lib/domain/notes/mentions";
import { KEY_FIGURES, TOMES } from "../../src/lib/frames/tomes";
import { emptyWizard } from "../../src/lib/party/wizard-logic";
import { getClass } from "../../src/lib/srd/index";
import { FAKED, stepUntil, stubModel } from "../fixtures/backstory/model";
import { sseResponse } from "../fixtures/lorekeeper/sse";
import { buildWorld, type Role, type World } from "./authz/world";
import { key } from "./helpers";

/**
 * BS1, the spoiler rule: GM secrets reach the checker and nothing else. Canary strings are seeded in every secret and
 * every shared place; the talker's request, every player-readable row and every error must hold no secret one.
 */

const SECRET = {
  incident: "CANARY_INCIDENT",
  mechanics: "CANARY_MECHANICS",
  gmPageTitle: "CANARY_GM_PAGE_TITLE",
  gmPage: "CANARY_GM_PAGE",
  gmNotes: "CANARY_GM_NOTES",
  unknownName: "CANARY_UNKNOWN_NAME",
  unknownText: "CANARY_UNKNOWN_TEXT",
} as const;
const SAFE = { pitch: "SHOWN_PITCH", overview: "SHOWN_OVERVIEW", page: "SHOWN_PAGE", known: "SHOWN_KNOWN_TEXT" } as const;
/** Written by the stubbed checker itself. */
const FROM_CHECKER = { flag: "CANARY_CHECKER_FLAG", steer: "CANARY_CHECKER_STEER" } as const;
const NEVER_SHOWN = [...Object.values(SECRET), ...Object.values(FROM_CHECKER)];

const found = (text: string, marks: readonly string[]) => marks.filter((m) => text.includes(m));

async function page(w: World, who: Role, title: string, text: string, visibility?: "everyone" | "gm") {
  const campaignId = w.campaignId;
  const id = await w.as(who).mutation(api.notes.createPage, { campaignId, kind: "collection" });
  await w.as(who).mutation(api.notes.renamePage, { campaignId, page: id, title });
  await w.as(who).mutation(api.notesEntries.add, { campaignId, page: id, kind: "note", text });
  if (visibility !== undefined) await w.as(who).mutation(api.notesSharing.setVisibility, { campaignId, page: id, visibility });
}

/** A custom campaign with a canary in each place. */
async function canaryWorld() {
  const w = await buildWorld();
  const { campaignId } = w;
  const gm = w.as("gm");
  await w.t.run((ctx) =>
    ctx.db.patch("campaigns", campaignId, {
      frameId: "custom",
      custom: { pitch: SAFE.pitch, tones: [], themes: "", touchstones: "", partySize: 4, startingTier: 1, background: "" },
      tome: { overview: SAFE.overview, incident: SECRET.incident, mechanics: SECRET.mechanics },
    }),
  );
  const entry = async (patch: { name: string; pdesc: string; gmn: string; known: boolean }) => {
    const { entryId } = await gm.mutation(api.codex.create, { campaignId, kind: "character", idempotencyKey: key() });
    await gm.mutation(api.codex.update, { entryId, patch });
    return entryId;
  };
  await entry({ name: "Old Mag", pdesc: SAFE.known, gmn: SECRET.gmNotes, known: true });
  const hidden = await entry({ name: SECRET.unknownName, pdesc: SECRET.unknownText, gmn: "", known: false });
  await page(w, "gm", SECRET.gmPageTitle, SECRET.gmPage);
  await page(w, "gm", "House rules", `${SAFE.page} by ${formatToken(SECRET.unknownName, hidden)}`, "everyone");
  return w;
}

const contextOf = (w: World, who: Exclude<Role, "anon">, about?: BackstoryAbout) =>
  w.t.run(async (ctx) => buildSafeContext(ctx, (await ctx.db.get("users", w.users[who]))!, (await ctx.db.get("campaigns", w.campaignId))!, about));

const finish = (w: World) =>
  stepUntil(async () => (await w.t.run((ctx) => ctx.db.query("backstoryMessages").collect())).every((m) => m.status !== "pending" && m.status !== "streaming"));

describe("spoilers", () => {
  let model = stubModel();
  let logged: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers(FAKED);
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    model = stubModel();
    vi.stubGlobal("fetch", model.fetch);
    logged = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ANTHROPIC_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Everything a player can query about their conversations, plus the raw rows. */
  async function playerSees(w: World) {
    const { campaignId } = w;
    const player = w.as("player");
    const list = await player.query(api.backstory.listConversations, { campaignId });
    const pages = await Promise.all(
      list.mine.map((c) => player.query(api.backstory.listMessages, { campaignId, conversationId: c._id, paginationOpts: { numItems: 50, cursor: null } })),
    );
    const rows = await w.t.run(async (ctx) => [await ctx.db.query("backstoryConversations").collect(), await ctx.db.query("backstoryMessages").collect()]);
    return JSON.stringify([list, pages, rows]);
  }

  test("every secret reaches the checker; the talker, the rows, the titles and the errors hold none", async () => {
    const w = await canaryWorld();
    const { campaignId } = w;
    // The checker leaks as hard as it can: a secret in the flag, and free text instead of a steer id.
    model.says("checker", JSON.stringify({ steer: `${FROM_CHECKER.steer} ${SECRET.incident}`, flag: `${FROM_CHECKER.flag} ${SECRET.incident}` }));
    const { conversationId } = await w.as("player").mutation(api.backstory.start, { campaignId, message: "I grew up at sea." });
    await finish(w);

    expect(model.calls.map((c) => c.kind)).toEqual(["checker", "talker"]);
    const [checker, talker] = model.calls.map((c) => c.raw) as [string, string];
    expect(found(checker, Object.values(SECRET))).toEqual(Object.values(SECRET));
    expect(found(talker, NEVER_SHOWN)).toEqual([]);
    expect(found(talker, Object.values(SAFE))).toEqual(Object.values(SAFE));
    expect(talker).toContain("I grew up at sea.");
    expect(JSON.stringify(model.of("talker")[0]!.body.messages)).not.toContain("next_direction>");

    const flags = await w.t.run((ctx) => ctx.db.query("backstoryFlags").collect());
    expect(flags).toMatchObject([{ campaignId, conversationId, userId: w.users.player, text: `${FROM_CHECKER.flag} ${SECRET.incident}` }]);
    expect(found(await playerSees(w), NEVER_SHOWN)).toEqual([]);

    // The next message: the flag does not come back through the history either.
    await w.as("player").mutation(api.backstory.ask, { campaignId, conversationId, message: "My mother was a smuggler." });
    await finish(w);
    expect(found(model.of("talker")[1]!.raw, NEVER_SHOWN)).toEqual([]);
    expect(found(await playerSees(w), NEVER_SHOWN)).toEqual([]);
  });

  test("a failed call leaks nothing into the row or the log", async () => {
    const w = await canaryWorld();
    const echo = () => new Response(JSON.stringify({ type: "error", error: { type: "api_error", message: "down" } }), { status: 500 });
    model.answer("checker", echo);
    model.answer("talker", echo);
    await w.as("player").mutation(api.backstory.start, { campaignId: w.campaignId, message: "Hello" });
    await finish(w);
    const seen = await playerSees(w);
    expect(seen).toContain("BACKSTORY_FAILED");
    expect(found(seen, NEVER_SHOWN)).toEqual([]);
    expect(found(JSON.stringify(logged.mock.calls), NEVER_SHOWN)).toEqual([]);
  });

  test("a valid steer reaches the talker as the fixed sentence only", async () => {
    const w = await canaryWorld();
    model.says("checker", '{"steer":"loosen","flag":null}');
    await w.as("player").mutation(api.backstory.start, { campaignId: w.campaignId, message: "Hello" });
    await finish(w);
    expect(model.of("talker")[0]!.body.messages.at(-1)!.content.at(-1)!.text).toMatch(/^<next_direction>\nInvite the player to keep one detail/);
    expect(await playerSees(w)).not.toContain("loosen");
    expect(await w.t.run((ctx) => ctx.db.query("backstoryFlags").collect())).toEqual([]);
  });

  test("a published frame: the talker reads the overview and nothing of the rest of the tome", async () => {
    const w = await buildWorld();
    await w.as("player").mutation(api.backstory.start, { campaignId: w.campaignId, message: "Hello" });
    await finish(w);
    const text = (kind: "talker" | "checker") =>
      model
        .of(kind)[0]!
        .body.messages.flatMap((m) => m.content.map((c) => c.text))
        .join("\n");
    const escaped = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const tome = TOMES.witherwild;
    expect(text("talker")).toContain(escaped(tome.overview.paragraphs[0]!));

    // Distinctive sentences and names: the ones the shared text (pitch, overview) does not use itself.
    const shared = JSON.stringify(await contextOf(w, "player"));
    const sentences = [...tome.incident.paragraphs, ...tome.mechanics.rules.map((r) => r.text)].flatMap((p) => p.split(/(?<=\.)\s+/)).filter((s) => s.length > 40);
    const names = [...KEY_FIGURES.witherwild, ...tome.incident.figures].map((f) => f.name);
    const secrets = [...sentences, ...names].filter((s) => !JSON.stringify([tome.overview.paragraphs]).includes(s)).map(escaped);
    expect(secrets.length).toBeGreaterThan(5);
    expect(found(text("talker"), secrets)).toEqual([]);
    expect(found(shared, secrets)).toEqual([]);
    expect(found(text("checker"), secrets).length).toBeGreaterThan(5);
  });

  test("nothing secret in the campaign: no checker call", async () => {
    const w = await buildWorld();
    await w.t.run((ctx) => ctx.db.patch("campaigns", w.campaignId, { frameId: "custom" }));
    await w.t.run(async (ctx) => {
      for (const row of await ctx.db.query("codexEntries").collect()) await ctx.db.delete("codexEntries", row._id);
    });
    await w.as("player").mutation(api.backstory.start, { campaignId: w.campaignId, message: "Hello" });
    await finish(w);
    expect(model.calls.map((c) => c.kind)).toEqual(["talker"]);
  });

  test("the checker's reply can be cut or late: sseResponse with half a JSON gives none", async () => {
    const w = await canaryWorld();
    model.answer("checker", () => sseResponse(`event: message_start\ndata: {"type":"message_start"}\n\n`));
    await w.as("player").mutation(api.backstory.start, { campaignId: w.campaignId, message: "Hello" });
    await finish(w);
    expect(await playerSees(w)).toContain("Who raised them?");
  });
});

describe("buildSafeContext", () => {
  test("the asker's own character with its class's questions; the others by public details only", async () => {
    const w = await canaryWorld();
    await w.t.run(async (ctx) => {
      const b = (await ctx.db.get("characters", w.characterB))!;
      await ctx.db.patch("characters", b._id, { sheet: { ...b.sheet, notes: "B_NOTES", background: ["B_BACKGROUND"], connections: ["B_CONNECTION"], description: "B_DESCRIPTION" } });
      const a = (await ctx.db.get("characters", w.characterA))!;
      await ctx.db.patch("characters", a._id, { sheet: { ...a.sheet, background: ["My aunt."] } });
    });
    const context = await contextOf(w, "player");
    const warrior = getClass("warrior")!;
    expect(context.character).toMatchObject({ name: "Ash", className: warrior.name, draft: false });
    expect(context.character!.background[0]).toEqual({ question: warrior.backgroundQuestions[0], answer: "My aunt." });
    expect(context.party.map((c) => Object.keys(c).sort())).toEqual([["ancestry", "className", "community", "name", "subclass"]]);
    expect(context.party[0]!.name).toBe("Bryn");
    expect(JSON.stringify(context)).not.toMatch(/B_[A-Z]+/);
  });

  test("without a character, the asker's own wizard draft; the GM gets no more than a player", async () => {
    const w = await canaryWorld();
    const draft = { ...emptyWizard(), classId: "warrior", name: "Wren", background: ["A lighthouse."] };
    const insert = (who: "grantee" | "coGm", name: string) =>
      w.t.run((ctx) =>
        ctx.db.insert("userDrafts", { userId: w.users[who], kind: "characterWizard", campaignId: w.campaignId, schemaVersion: 1, data: JSON.stringify({ ...draft, name }), updatedAt: 1 }),
      );
    await insert("grantee", "Wren");
    await insert("coGm", "OTHER_DRAFT");
    const context = await contextOf(w, "grantee");
    expect(context.character).toMatchObject({ draft: true, name: "Wren", className: "Warrior" });
    expect(context.character!.background[0]!.answer).toBe("A lighthouse.");
    expect(JSON.stringify(context)).not.toContain("OTHER_DRAFT");

    const gm = await contextOf(w, "gm");
    expect(gm.character).toBeNull();
    expect(found(JSON.stringify(gm), Object.values(SECRET))).toEqual([]);
  });
});

describe("which character a conversation is about", () => {
  const withDraft = async () => {
    const w = await canaryWorld();
    const draft = { ...emptyWizard(), classId: "druid", name: "Wren", background: ["A lighthouse."] };
    await w.t.run((ctx) =>
      ctx.db.insert("userDrafts", { userId: w.users.player, kind: "characterWizard", campaignId: w.campaignId, schemaVersion: 1, data: JSON.stringify(draft), updatedAt: 1 }),
    );
    return w;
  };

  test("the wizard's link: the draft, though the player has a character in play; that character is not listed as a party member", async () => {
    const w = await withDraft();
    expect((await contextOf(w, "player")).character).toMatchObject({ name: "Ash", draft: false });
    const context = await contextOf(w, "player", { kind: "draft" });
    expect(context.character).toMatchObject({ name: "Wren", draft: true, className: "Druid" });
    expect(context.party.map((c) => c.name)).toEqual(["Bryn"]);
  });

  test("a sheet's link: that sheet when it is the asker's own, else their own character (never another player's)", async () => {
    const w = await withDraft();
    expect((await contextOf(w, "player", { kind: "character", characterId: w.characterA })).character).toMatchObject({ name: "Ash" });
    const other = await contextOf(w, "player", { kind: "character", characterId: w.characterB });
    expect(other.character).toMatchObject({ name: "Ash" });
    expect(other.party.map((c) => c.name)).toEqual(["Bryn"]);
  });

  test("start stores it and the talker is sent the draft", async () => {
    vi.useFakeTimers(FAKED);
    process.env.ANTHROPIC_API_KEY = "sk-ant-test";
    const model = stubModel();
    vi.stubGlobal("fetch", model.fetch);
    try {
      const w = await withDraft();
      await w.as("player").mutation(api.backstory.start, { campaignId: w.campaignId, about: { kind: "draft" } });
      await finish(w);
      const talker = model.of("talker")[0]!.raw;
      expect(talker).toContain("Wren");
      expect(talker).not.toContain("Ash");
    } finally {
      vi.useRealTimers();
      delete process.env.ANTHROPIC_API_KEY;
      vi.unstubAllGlobals();
    }
  });
});

describe("safeContext.ts reads nothing GM-only (structural)", () => {
  const read = (file: string) => readFileSync(resolve(__dirname, "../../convex", file), "utf8");
  const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  const importsOf = (source: string) => [...source.matchAll(/^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1]!);
  const source = read("lib/backstory/safeContext.ts");

  test("imports only these modules, never the secret one", () => {
    expect(importsOf(source).sort()).toEqual(
      [
        "../../../src/lib/backstory/prompt",
        "../../../src/lib/domain/notes/mentions",
        "../../../src/lib/frames/index",
        "../../../src/lib/frames/tomes",
        "../../../src/lib/party/wizard-draft",
        "../../../src/lib/srd/index",
        "../../../src/lib/validation/characters",
        "../../_generated/dataModel",
        "../../_generated/server",
        "../characterSheet",
        "../codex",
        "../notes",
        // Stored shapes only (which character a conversation is about); it reads no table.
        "./validators",
      ].sort(),
    );
  });

  test("reads only the GM's shared pages and the asker's draft itself, and names no secret field", () => {
    const tables = [...source.matchAll(/\.(?:query|get)\(\s*"([A-Za-z]+)"/g)].map((m) => m[1]!);
    expect([...new Set(tables)].sort()).toEqual(["journalEntries", "journalPages", "journals", "userDrafts"]);
    expect(code(source)).not.toMatch(/gmn|incident|mechanics|KEY_FIGURES|figures|secret/i);
  });

  test("the talker's prompt module knows no secret type, and only the run reads the secret context", () => {
    const prompt = readFileSync(resolve(__dirname, "../../src/lib/backstory/prompt.ts"), "utf8");
    expect(importsOf(prompt).sort()).toEqual(["../lorekeeper/prompt", "./limits", "./steers"]);
    const modules = import.meta.glob("../../convex/**/*.ts", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
    const users = Object.entries(modules).filter(([, text]) => importsOf(text).some((i) => i.endsWith("secretContext")));
    expect(users.map(([path]) => path)).toEqual(["../../convex/backstoryRun.ts"]);
    expect(importsOf(read("backstory.ts")).filter((i) => /secretContext|checker/.test(i))).toEqual([]);
    expect(code(read("backstory.ts"))).not.toContain("backstoryFlags");
  });
});
