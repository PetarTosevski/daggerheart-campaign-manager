// Plan homebrew HB1: homebrew ids (src/lib/homebrew/ids.ts). Keys are slugs; cards, items and adversaries get
// `hb-<key>`, features `<source>:homebrew:<key>`; neither collides with an SRD id, and every feature key fits the sheet's
// 60-character token key. docs/tasks/TASK-HB1.md.
import { describe, expect, it } from "vitest";

import { featureKey, parseFeatureId } from "@/lib/domain/feature-effects/ids";
import {
  HOMEBREW_KEY_MAX,
  homebrewFeatureId,
  homebrewId,
  homebrewKeyFor,
  isHomebrewId,
  isHomebrewKey,
  parseHomebrewId,
} from "@/lib/homebrew/ids";
import { adversaryTable } from "@/lib/srd/adversaries";
import { CLASSES } from "@/lib/srd/classes";
import { ANCESTRIES, COMMUNITIES } from "@/lib/srd/heritage";
import { ARMOR, DOMAIN_CARDS, WEAPONS } from "@/lib/srd/index";
import { SUBCLASSES } from "@/lib/srd/subclasses";

/** The card effect id pattern of convex/lib/conditionMarkers.ts (`card:<cardId>:<n>`). */
const CARD_EFFECT = /^card:([a-z0-9-]+):\d+$/;

describe("keys", () => {
  it("accepts slugs up to HOMEBREW_KEY_MAX and refuses anything else", () => {
    for (const key of ["a", "fireball", "fireball-2", "x".repeat(HOMEBREW_KEY_MAX)]) expect(isHomebrewKey(key)).toBe(true);
    for (const key of ["", "-a", "a-", "a--b", "A", "a b", "a:b", "a_b", "x".repeat(HOMEBREW_KEY_MAX + 1)]) expect(isHomebrewKey(key)).toBe(false);
  });

  it("makes a fresh key from a name, with -2, -3 when taken, always valid", () => {
    expect(homebrewKeyFor("Book of Ava", [])).toBe("book-of-ava");
    expect(homebrewKeyFor("Book of Ava", ["book-of-ava"])).toBe("book-of-ava-2");
    expect(homebrewKeyFor("Book of Ava", ["book-of-ava", "book-of-ava-2"])).toBe("book-of-ava-3");
    expect(homebrewKeyFor("Ranger’s Focus!", [])).toBe("rangers-focus");
    expect(homebrewKeyFor("!!!", [])).toBe("entry");
    const long = "A very long name that goes on and on past the cap";
    const key = homebrewKeyFor(long, [homebrewKeyFor(long, [])]);
    expect(isHomebrewKey(key)).toBe(true);
    expect(key.endsWith("-2")).toBe(true);
  });
});

describe("ids", () => {
  it("builds and parses entry and feature ids", () => {
    expect(homebrewId("fireball")).toBe("hb-fireball");
    expect(homebrewFeatureId("class", "rally-2")).toBe("class:homebrew:rally-2");
    expect(parseHomebrewId("hb-fireball")).toEqual({ kind: "entry", key: "fireball" });
    expect(parseHomebrewId("ancestry:homebrew:thick-hide")).toEqual({ kind: "feature", source: "ancestry", key: "thick-hide" });
    for (const id of ["fireball", "hb-", "hb-Bad", "class:bard:rally", "hope:bard", "class:homebrew:", "beastform:homebrew:x", "class:homebrew:x:y"]) {
      expect(parseHomebrewId(id)).toBeNull();
    }
    expect(() => homebrewFeatureId("hope", "x")).toThrow();
  });

  it("a feature id reads as owner `homebrew` and its longest key fits the 60-character token key", () => {
    const longest = homebrewFeatureId("community", "x".repeat(HOMEBREW_KEY_MAX));
    expect(parseFeatureId(longest)).toEqual({ source: "community", owner: "homebrew", slug: "x".repeat(HOMEBREW_KEY_MAX) });
    const sub = homebrewFeatureId("subclass", "x".repeat(HOMEBREW_KEY_MAX));
    expect(featureKey(sub).length).toBeLessThanOrEqual(60);
  });

  it("an entry id matches the card effect pattern", () => {
    expect(CARD_EFFECT.exec(`card:${homebrewId("x".repeat(HOMEBREW_KEY_MAX))}:3`)?.[1]).toBe(`hb-${"x".repeat(HOMEBREW_KEY_MAX)}`);
  });

  it("no SRD id is a homebrew id, and no SRD feature owner is `homebrew`", () => {
    const ids = [...DOMAIN_CARDS, ...WEAPONS, ...ARMOR, ...adversaryTable()].map((e) => e.id);
    expect(ids.filter((id) => id.startsWith("hb-") || isHomebrewId(id))).toEqual([]);
    const owners = [...CLASSES, ...SUBCLASSES, ...ANCESTRIES, ...COMMUNITIES].map((e) => e.id);
    expect(owners).not.toContain("homebrew");
  });
});
