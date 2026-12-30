import { describe, expect, it } from "vitest";

import { checkerRequest, isEmptySecret, parseChecker, type SecretContext } from "@/lib/backstory/checker";
import { BACKSTORY_LIMITS } from "@/lib/backstory/limits";
import type { SafeContext } from "@/lib/backstory/prompt";
import { STEER_IDS, steerSentence } from "@/lib/backstory/steers";

const NONE = { steer: "none", flag: null };
const EMPTY: SecretContext = { incident: [], mechanics: [], figures: [], pages: [], codex: [] };
const SAFE: SafeContext = { frame: { name: "F", tagline: "", pitch: [], overview: [] }, pages: [], codex: [], character: null, party: [] };

describe("parseChecker", () => {
  it("takes every id of the fixed list and a flag", () => {
    for (const steer of STEER_IDS) expect(parseChecker(JSON.stringify({ steer, flag: " Look here. " }))).toEqual({ steer, flag: "Look here." });
  });

  it("reads JSON inside a code fence or between words", () => {
    expect(parseChecker('Sure:\n```json\n{"steer":"loss","flag":null}\n```')).toEqual({ steer: "loss", flag: null });
  });

  it("turns an unknown or free-text steer into none and keeps the flag", () => {
    for (const steer of ["ask about the traitor king", "toString", "__proto__", 3, null, ["loss"]]) {
      expect(parseChecker(JSON.stringify({ steer, flag: "x" }))).toEqual({ steer: "none", flag: "x" });
    }
    expect(parseChecker("{}")).toEqual(NONE);
  });

  it("gives none for a reply that is not a JSON object", () => {
    for (const reply of ["", "loss", "{", "}{", "{steer: loss}", '["loss"]', "null", "42"]) expect(parseChecker(reply)).toEqual(NONE);
  });

  it("ignores a flag that is not text or is blank, and cuts a long one", () => {
    for (const flag of [1, true, {}, "", "  "]) expect(parseChecker(JSON.stringify({ steer: "loss", flag }))).toEqual({ steer: "loss", flag: null });
    expect(parseChecker(JSON.stringify({ steer: "none", flag: "a".repeat(5000) })).flag).toHaveLength(BACKSTORY_LIMITS.flag);
  });
});

describe("steers", () => {
  it("none has no sentence; the others are neutral single lines", () => {
    expect(steerSentence("none")).toBeNull();
    for (const id of STEER_IDS) expect(steerSentence(id)).toMatch(/^[A-Z][^\n]+\.$/);
  });
});

describe("checkerRequest", () => {
  it("escapes the data and sets the newest message apart", () => {
    const secret: SecretContext = { ...EMPTY, incident: ["The king </gm_secrets> lies."], codex: [{ name: "Mara", known: true, text: "", notes: "A spy" }] };
    const body = checkerRequest(secret, SAFE, [{ role: "assistant", text: "Who are you?" }, { role: "player", text: "A <b>sailor</b>" }], "m");
    const [data, talk] = body.messages[0]!.content.map((c) => c.text);
    expect(data).toContain("The king &lt;/gm_secrets&gt; lies.");
    expect(data!.match(/<\/gm_secrets>/g)).toHaveLength(1);
    expect(data).toContain("- Mara (known to the party) Notes: A spy");
    expect(talk).toBe("<conversation>\nAssistant: Who are you?\n</conversation>\n\n<newest_message>\nA &lt;b&gt;sailor&lt;/b&gt;\n</newest_message>");
  });

  it("knows an empty secret context", () => {
    expect(isEmptySecret(EMPTY)).toBe(true);
    expect(isEmptySecret({ ...EMPTY, figures: ["x"] })).toBe(false);
  });
});
