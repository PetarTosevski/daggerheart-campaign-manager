import { expect, jest, test } from "@jest/globals";
import { act, renderHook } from "@testing-library/react-native";
import fs from "node:fs";
import path from "node:path";

import { effectsTextOf, linkEffects, type FeatureEffectEntry } from "../../../../../src/lib/adversaries/custom";
import { checkDraft } from "../../../../../src/lib/homebrew/editor/check";
import { rootNode } from "../../../../../src/lib/homebrew/editor/form";
import { effectText, getAt, openEffect, type Draft } from "../../../../../src/lib/homebrew/editor/state";
import type { Path } from "../../../../../src/lib/homebrew/effect-schema/issues";
import type { DescriptorNode, EffectKind } from "../../../../../src/lib/homebrew/effect-schema/types";
import { ADVERSARY_EFFECTS } from "../../../../../src/lib/srd/adversary-effects";
import { CARD_EFFECTS } from "../../../../../src/lib/srd/card-effects";
import { FEATURE_EFFECTS } from "../../../../../src/lib/srd/feature-effects";
import { useEffectDraft } from "../../../src/features/homebrew/effect-editor/draft";
import { isScreen, nodeAt, partText, screensTo } from "../../../src/features/homebrew/effect-editor/parts";

// Plan homebrew PH2: no effect of the books is lost, changed or out of reach in the phone's editor.

const BOOKS: readonly [EffectKind, ReadonlyMap<string, unknown>, number][] = [
  ["card", CARD_EFFECTS, 196],
  ["feature", FEATURE_EFFECTS, 277],
  ["adversary", ADVERSARY_EFFECTS, 267],
];

jest.setTimeout(120_000);

test.each(BOOKS.slice(0, 2))("every %s effect opens unedited and is the same text again after a change is undone", async (_kind, entries, count) => {
  expect(entries.size).toBe(count);
  const texts = [...entries.values()].map((entry) => JSON.stringify(entry));
  const hook = await renderHook(({ text }: { text: string }) => useEffectDraft(text), { initialProps: { text: texts[0] } });
  for (const text of texts) {
    await hook.rerender({ text });
    expect(hook.result.current).toMatchObject({ edited: false, conflict: false, unreadable: null });
    expect(effectText(hook.result.current.value)).toBe(text);
    const uses = getAt(hook.result.current.value, ["uses"]) as unknown[];
    await act(() => hook.result.current.edit({ op: "insert", path: ["uses"], index: uses.length, item: {} }));
    expect(hook.result.current.edited).toBe(true);
    await act(() => hook.result.current.edit({ op: "remove", path: ["uses"], index: uses.length }));
    expect(hook.result.current.edited).toBe(false);
    expect(effectText(hook.result.current.value)).toBe(text);
    await act(() => hook.result.current.drop());
  }
});

test("every adversary's effects come back equal from the list the block's editor holds", () => {
  for (const [id, entries] of ADVERSARY_EFFECTS) {
    const text = JSON.stringify(entries);
    const features = (JSON.parse(text) as FeatureEffectEntry[]).map((entry) => ({ name: String(entry.feature) }));
    const links = linkEffects(features, text);
    expect(links === null ? id : effectsTextOf(links, features)).toBe(text);
  }
});

/** Every value inside an effect, by path. */
function valuesIn(value: unknown, at: Path = []): Path[] {
  if (value === null || typeof value !== "object") return [at];
  return [at, ...Object.entries(value).flatMap(([key, child]) => valuesIn(child, [...at, Array.isArray(value) ? Number(key) : key]))];
}

/** What is wrong with how one effect is cut into screens. */
function outOfReach(root: DescriptorNode, draft: Draft, base: Path): string[] {
  const wrong: string[] = [];
  for (const at of valuesIn(getAt(draft, base), base)) {
    const node = nodeAt(root, draft, at);
    if (node === undefined) {
      wrong.push(`${at.join(".")}: no form`);
      continue;
    }
    const screens = screensTo(root, draft, base, at);
    // Each screen is one step inside the one before, and the value stands on the last.
    if (screens.some((screen, i) => i > 0 && (screen.length <= screens[i - 1].length || !isScreen(root, draft, screen)))) wrong.push(`${at.join(".")}: screens`);
    if (isScreen(root, draft, at) && at.length > base.length) {
      const said = partText(node, getAt(draft, at), String(at[at.length - 1]));
      if (/undefined|\[object|null/.test(said)) wrong.push(`${at.join(".")}: “${said}”`);
    }
  }
  return wrong;
}

test.each(BOOKS)("every part of every %s effect has a form on a screen that can be reached, and nothing is refused", (kind, entries, count) => {
  expect(entries.size).toBe(count);
  const wrong: string[] = [];
  for (const [id, entry] of entries) {
    const opened = openEffect(JSON.stringify(entry));
    if (!opened.ok) throw new Error(id);
    if (!checkDraft(kind, opened.draft).ok) wrong.push(`${id}: refused`);
    const bases: Path[] = kind === "adversary" ? (opened.draft as unknown[]).map((_, i) => [i]) : [[]];
    for (const base of bases) wrong.push(...outOfReach(rootNode(kind), opened.draft, base).map((problem) => `${id} ${problem}`));
  }
  expect(wrong).toEqual([]);
});

test("state, forms, summaries, checks and the test run are the website's, not a second copy", () => {
  const folder = path.resolve(__dirname, "../../../src/features/homebrew/effect-editor");
  const sources = fs.readdirSync(folder).map((file) => fs.readFileSync(path.join(folder, file), "utf8"));
  const all = sources.join("\n");
  const shared = ["check", "form", "layout", "sample-dice", "starters", "state", "summary", "test-run", "words"];
  for (const name of shared) expect(all).toContain(`src/lib/homebrew/editor/${name}"`);
  const editor = path.resolve(__dirname, "../../../../../src/lib/homebrew/editor");
  const names = shared.flatMap((name) => [...fs.readFileSync(path.join(editor, `${name}.ts`), "utf8").matchAll(/^export (?:const|function) (\w+)/gm)].map((match) => match[1]));
  expect(names.length).toBeGreaterThan(40);
  for (const name of names) expect(all).not.toMatch(new RegExp(`^(?:export )?(?:const|function) ${name}\\b`, "m"));
});
