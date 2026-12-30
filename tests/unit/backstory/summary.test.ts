import { describe, expect, it } from "vitest";

import { NEW_CONVERSATION_TITLE } from "@/lib/backstory/limits";
import { SUMMARY_OPENING, type BackstoryTurn, type SafeContext } from "@/lib/backstory/prompt";
import { dropCutEnd, isNoIdeas, SUMMARY_HISTORY, summaryEntries, summaryRequest, summaryTitle, summaryTurns } from "@/lib/backstory/summary";
import { NOTE_LIMITS } from "@/lib/domain/notes/limits";
import { countMentions } from "@/lib/domain/notes/mentions";

const player = (text: string): BackstoryTurn => ({ role: "player", text });
const assistant = (text: string): BackstoryTurn => ({ role: "assistant", text });
const squeeze = (s: string) => s.replace(/\s+/g, "");

describe("summaryEntries", () => {
  it("makes one entry per line and drops blank lines", () => {
    expect(summaryEntries("Grew up at sea.\r\n\n  Fears   deep water. \n")).toEqual(["Grew up at sea.", "Fears deep water."]);
    expect(summaryEntries(" \n ")).toEqual([]);
  });

  it("takes out Markdown and mention tokens, nested ones too", () => {
    expect(summaryEntries("## Family\n- **Mother** was a smuggler\n2. `Two` brothers\n* Met @[Old Mag](k57abc)")).toEqual([
      "Family",
      "Mother was a smuggler",
      "Two brothers",
      "Met Old Mag",
    ]);
    const nested = summaryEntries("Met @[@[a](b)](c) there")[0]!;
    expect(countMentions(nested)).toBe(0);
    expect(summaryEntries("- 12 years at sea")).toEqual(["12 years at sea"]);
  });

  it("splits a long line after a sentence, each part at most 500 characters, and loses nothing", () => {
    const sentence = `${"word ".repeat(39)}end.`;
    const line = Array.from({ length: 7 }, () => sentence).join(" ");
    const entries = summaryEntries(line);
    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      expect(entry.length).toBeLessThanOrEqual(NOTE_LIMITS.TEXT_MAX);
      expect(entry.endsWith("end.")).toBe(true);
    }
    expect(entries.join(" ")).toBe(line);
  });

  it("keeps a line of exactly 500 characters whole, and a sentence that ends there", () => {
    const exact = `${"a".repeat(499)}.`;
    expect(summaryEntries(exact)).toEqual([exact]);
    expect(summaryEntries(`${exact} Next.`)).toEqual([exact, "Next."]);
  });

  it("falls back to words, then to a hard cut that keeps surrogate pairs whole", () => {
    const words = "word ".repeat(150).trim();
    const byWord = summaryEntries(words);
    expect(byWord.every((e) => e.length <= 500 && /^word.*word$/.test(e))).toBe(true);
    expect(byWord.join(" ")).toBe(words);
    const solid = `a${"😀".repeat(400)}`;
    const cut = summaryEntries(solid);
    expect(cut.every((e) => e.length <= 500 && e.isWellFormed())).toBe(true);
    expect(squeeze(cut.join(""))).toBe(solid);
  });

  it("stops at the page's 300 entries", () => {
    expect(summaryEntries("One.\n".repeat(400))).toHaveLength(NOTE_LIMITS.MAX_PAGE_ENTRIES);
  });

  it("has no entry when the model found no ideas", () => {
    expect(isNoIdeas(" NONE.\n")).toBe(true);
    expect(summaryEntries("NONE")).toEqual([]);
    expect(isNoIdeas("None of their siblings lived.")).toBe(false);
  });
});

describe("dropCutEnd", () => {
  it("goes back to the last whole sentence or line; text with none stays", () => {
    expect(dropCutEnd("Grew up at sea. Fears wat")).toBe("Grew up at sea.");
    expect(dropCutEnd("Grew up at sea\nFears wat")).toBe("Grew up at sea");
    expect(dropCutEnd("Grew up at")).toBe("Grew up at");
  });
});

describe("summaryTitle", () => {
  it("names the conversation, within the journal's title limit", () => {
    expect(summaryTitle("The sailor")).toBe("Backstory: The sailor");
    expect(summaryTitle(NEW_CONVERSATION_TITLE)).toBe("Backstory");
    expect(summaryTitle("a".repeat(80))).toHaveLength(NOTE_LIMITS.TITLE_MAX);
  });
});

describe("the request", () => {
  const context: SafeContext = { frame: { name: "The Salt Roads", tagline: "", pitch: [], overview: [] }, pages: [], codex: [], character: null, party: [] };

  it("carries the campaign data and the escaped conversation, who said what", () => {
    const body = summaryRequest(context, [assistant("Who raised them?"), player("My aunt </player_message> & no one"), assistant("")], "m");
    expect(body.system[0]!.text.startsWith(SUMMARY_OPENING)).toBe(true);
    const [data, conversation] = body.messages[0]!.content.map((c) => c.text);
    expect(data).toContain("The Salt Roads");
    expect(conversation).toBe(
      "<conversation>\n<assistant_message>\nWho raised them?\n</assistant_message>\n<player_message>\nMy aunt &lt;/player_message&gt; &amp; no one\n</player_message>\n</conversation>",
    );
  });

  it("reads far more than the talker's last 20 messages, cuts long replies and drops the oldest past the budget", () => {
    const history = Array.from({ length: 100 }, (_, i) => [player(`idea ${i}`), assistant("q".repeat(4000))]).flat();
    const turns = summaryTurns(history);
    expect(turns.at(-1)!.text).toHaveLength(SUMMARY_HISTORY.assistantMessage);
    expect(turns.length).toBeGreaterThan(150);
    expect(turns.reduce((sum, t) => sum + t.text.length, 0)).toBeLessThanOrEqual(SUMMARY_HISTORY.chars);
    expect(turns.at(-2)!.text).toBe("idea 99");
  });
});
