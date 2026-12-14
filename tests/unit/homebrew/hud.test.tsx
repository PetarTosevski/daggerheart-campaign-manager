/**
 * Plan homebrew HB15 (docs/tasks/TASK-HB15.md): what the Combat Map shows about a card or feature comes from the
 * campaign's version. The HUD hand rendered inside the HomebrewProvider (Convex mocked): a copied card with an added
 * choice asks for it before it runs, its face shows the campaign's text and the Homebrew mark, and an edit that removes
 * a use reaches the open hand without a remount; the pure readers (feature plan, riders, reactions, results, attack mods,
 * art, used spells) read the same overlay.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { equippedWeapons } from "@/components/combat-map/actions/attack";
import { sheetMods } from "@/components/combat-map/actions/attack/mods";
import { extraTakesAllies } from "@/components/combat-map/actions/attack/riders";
import type { HandCard } from "@/components/combat-map/actions/hand/model";
import { HudHandBody } from "@/components/combat-map/hud/hand/body";
import { hopeNeed } from "@/components/combat-map/hud/hand/states";
import { PickProvider, usePick } from "@/components/combat-map/hud/pick";
import { featurePlan, riderPill } from "@/components/combat-map/hud/pick-feature/model";
import { cardArt } from "@/components/combat-map/hud/result/parts";
import { cardResultView } from "@/components/combat-map/hud/result";
import { HudProvider } from "@/components/combat-map/hud/state";
import { serverUseOf } from "@/components/combat-map/drawer/use/model";
import { allyRolledUse } from "@/components/combat-map/drawer/prompts/model";
import { usedSpellLines } from "@/components/cards/used-spells";
import { HomebrewProvider } from "@/components/homebrew/provider";
import { reactionCard } from "@/lib/combat-map/reactions";
import { buildOverlay, NO_HOMEBREW } from "@/lib/homebrew/overlay";
import type { HomebrewCardRow, HomebrewContent, HomebrewFeatureRow } from "@/lib/homebrew/types";
import { cardEffect } from "@/lib/srd/card-effects";
import { DOMAIN_CARDS } from "@/lib/srd/domain-cards";

import type { Id } from "../../../convex/_generated/dataModel";

const calls: { name: string; args: Record<string, unknown> }[] = [];
const queries: Record<string, unknown> = {};
let content: HomebrewContent | undefined;
const functionName = (ref: unknown) => String((ref as Record<symbol, unknown>)[Symbol.for("functionName")] ?? ref);

vi.mock("convex/react", () => ({
  useQueries: (request: Record<string, unknown>) => ("content" in request && content !== undefined ? { content } : {}),
  useQuery: (ref: unknown, args: unknown) => (args === "skip" ? undefined : queries[functionName(ref)]),
  useMutation: (ref: unknown) => {
    const name = functionName(ref);
    const run = async (args: Record<string, unknown>) => {
      calls.push({ name, args });
      return null;
    };
    return Object.assign(run, { withOptimisticUpdate: () => run });
  },
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
});

afterEach(() => {
  calls.length = 0;
  content = undefined;
  for (const k of Object.keys(queries)) delete queries[k];
  window.localStorage.clear();
});

// ---------------------------------------------------------------- fixtures

const CAMPAIGN = "c1" as Id<"campaigns">;
const MOSS = "ch-moss" as Id<"characters">;
const FRENZY = DOMAIN_CARDS.find((c) => c.id === "frenzy")!;

const json = (v: unknown) => JSON.stringify(v);
const empty = (over: Partial<HomebrewContent> = {}): HomebrewContent => ({ cards: [], features: [], items: [], ...over });

/** A replacing copy of Frenzy with its own text and effect entry. */
const frenzyCopy = (effects: unknown, over: Partial<HomebrewCardRow> = {}): HomebrewCardRow => ({
  key: "frenzy",
  mode: "replace",
  basedOn: "frenzy",
  schemaVersion: 1,
  version: 2,
  name: "Frenzy",
  domain: "blade",
  level: 8,
  type: "ability",
  recallCost: 3,
  text: "Campaign Frenzy text.",
  effects: json(effects),
  ...over,
});

const FRENZY_ENTRY = cardEffect("frenzy")!;
/** Frenzy with a choice before it runs (the GM added it). */
const WITH_CHOICE = {
  uses: [
    {
      ...FRENZY_ENTRY.uses[0],
      steps: [
        { kind: "choose", id: "fury", label: "Pick your fury", timing: "beforeRoll", options: [{ id: "red", label: "Red", steps: [] }, { id: "black", label: "Black", steps: [] }] },
        ...FRENZY_ENTRY.uses[0]!.steps,
      ],
    },
  ],
};

const handUse = (useId: string, name: string): HandCard["uses"][number] => ({
  useId,
  name,
  activation: "action",
  ready: true,
  resetLabel: null,
  usesLeft: null,
  rolls: false,
  targets: null,
  choices: [],
});

const handCard = (uses: HandCard["uses"], over: Partial<HandCard> = {}): HandCard => ({
  cardId: "frenzy",
  name: "Frenzy",
  domain: "blade",
  level: 8,
  type: "ability",
  recallCost: 3,
  place: "loadout",
  usage: "combat",
  state: "ready",
  resetLabel: null,
  tokens: 0,
  uses,
  ...over,
});

function setHand(loadout: HandCard[]) {
  queries["combatCardsReads:hand"] = { characterId: MOSS, loadout, vault: [] };
  queries["charactersReads:get"] = { _id: MOSS, sheet: { hope: 3, experiences: [], level: 8 } };
}

function SessionId() {
  const pick = usePick();
  return <span data-testid="session">{pick.session?.spec.id ?? "none"}</span>;
}

function tree(hasHomebrew: boolean) {
  return (
    <HomebrewProvider campaignId={CAMPAIGN} hasHomebrew={hasHomebrew}>
      <HudProvider>
        <PickProvider>
          <HudHandBody
            campaignId={CAMPAIGN}
            mapId={"m1" as Id<"combatMaps">}
            characterId={MOSS}
            name="Moss"
            mode="own"
            canPlay
            creatures={[{ tokenId: "t-moss" as Id<"combatTokens">, name: "You", side: "self" }]}
            pickedEnemies={[]}
          />
          <SessionId />
        </PickProvider>
      </HudProvider>
    </HomebrewProvider>
  );
}

const face = () => screen.getByTestId("combat-hand-card");

// ---------------------------------------------------------------- the hand

describe("HB15: the HUD hand reads the campaign's version", () => {
  it("without homebrew the book's Frenzy asks nothing: Use sends it at once, and the face has no Homebrew mark", async () => {
    setHand([handCard([handUse("main", "Frenzy")])]);
    render(tree(false));
    expect(face()).not.toHaveAttribute("data-homebrew");
    expect(within(face()).getByText(FRENZY.text.split("\n")[0]!, { exact: false })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Use Frenzy" })));
    expect(calls.map((c) => c.name)).toContain("combatCards:useCard");
    expect(screen.getByTestId("session").textContent).toBe("none");
  });

  it("a copy with an added choice asks for it in the HUD before it runs; its face shows the campaign's text and the mark", async () => {
    content = empty({ cards: [frenzyCopy(WITH_CHOICE)] });
    setHand([handCard([handUse("main", "Frenzy")])]);
    render(tree(true));
    expect(face()).toHaveAttribute("data-homebrew", "true");
    expect(within(face()).getByText(/· Homebrew/)).toBeTruthy();
    expect(within(face()).getByText("Campaign Frenzy text.")).toBeTruthy();
    // A copy keeps its original's art (the existing face draws it).
    expect(face().querySelector("img")).not.toBeNull();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Use Frenzy" })));
    expect(calls.map((c) => c.name)).not.toContain("combatCards:useCard");
    expect(screen.getByTestId("session").textContent).toBe(`card:${MOSS}:frenzy`);
  });

  it("an edit that removes a use reaches the open hand without a reload (same mounted tree)", () => {
    const twoUses = { uses: [{ ...FRENZY_ENTRY.uses[0] }, { ...FRENZY_ENTRY.uses[0], id: "rage", name: "Rage", limit: undefined }] };
    content = empty({ cards: [frenzyCopy(twoUses)] });
    setHand([handCard([handUse("main", "Frenzy"), handUse("rage", "Rage")])]);
    const view = render(tree(true));
    expect(within(face()).getByText("2 spells")).toBeTruthy();
    // The GM removes Rage: the server's hand and the overlay both change; nothing remounts.
    const before = face();
    content = empty({ cards: [frenzyCopy({ uses: [{ ...FRENZY_ENTRY.uses[0], limit: undefined }] }, { version: 3 })] });
    setHand([handCard([handUse("main", "Frenzy")])]);
    view.rerender(tree(true));
    expect(face()).toBe(before);
    expect(within(face()).queryByText("2 spells")).toBeNull();
    // The book's "once per long rest" limit is gone from the edited use: no limit badge either.
    expect(within(face()).queryByRole("list", { name: "Cost and limit" })).toBeNull();
  });

  it("a card made from scratch has no art: the face keeps the art box without a picture", () => {
    content = empty({ cards: [{ ...frenzyCopy({ uses: [] }), key: "mine", mode: "beside", basedOn: undefined, name: "Mine" }] });
    setHand([handCard([], { cardId: "hb-mine", name: "Mine", state: "passive" })]);
    render(tree(true));
    expect(face()).toHaveAttribute("data-homebrew", "true");
    expect(face().querySelector(".cmh-art")).not.toBeNull();
    expect(face().querySelector("img")).toBeNull();
  });
});

// ---------------------------------------------------------------- the pure readers

describe("HB15: the Combat Map's pure readers take the overlay", () => {
  const hopeCost = { uses: [{ ...FRENZY_ENTRY.uses[0], costs: [{ kind: "hope", amount: { kind: "fixed", value: 2 } }] }] };
  const overlay = buildOverlay(empty({ cards: [frenzyCopy(hopeCost)] }));

  it("costs, riders, results and art read the campaign's card", () => {
    const frenzy = handCard([handUse("main", "Frenzy")]);
    expect(hopeNeed(frenzy)).toBe(0);
    expect(hopeNeed(frenzy, overlay)).toBe(2);
    const rider = { source: "card" as const, id: "frenzy", useId: "main" };
    expect(riderPill(rider)).toBeNull();
    expect(riderPill(rider, overlay)).toEqual({ amount: 2, resource: "hope" });
    expect(extraTakesAllies(rider, overlay)).toBe(false);
    const scratch = buildOverlay(empty({ cards: [{ ...frenzyCopy({ uses: [] }), key: "mine", mode: "beside", basedOn: undefined }] }));
    expect(cardArt("hb-mine", scratch)).toBeNull();
    expect(cardArt("frenzy", overlay)).not.toBeNull();
    const result = { entryId: "e1", cardId: "frenzy", useId: "main", roll: null, damage: [], success: true, targets: [], prompts: [], minionOffer: null };
    expect(cardResultView({ characterId: "c", actorName: "Moss", cardName: "Frenzy", result, names: new Map(), overlay }).title).toBe("Frenzy");
  });

  it("a reaction card answering a hit shows the campaign's name and the Homebrew mark", () => {
    expect(reactionCard("frenzy").homebrew).toBe(false);
    const card = reactionCard("frenzy", overlay);
    expect(card).toMatchObject({ name: "Frenzy", text: "Campaign Frenzy text.", homebrew: true });
  });

  it("a feature's Use plan follows the campaign: an added choice is asked, a removed use falls back to the drawer", () => {
    const id = "class:ranger:rangers-focus";
    expect(featurePlan(id, undefined).kind).not.toBe("classic");
    const row = (effects: unknown): HomebrewFeatureRow => ({ key: "focus", mode: "replace", basedOn: id, schemaVersion: 1, version: 1, source: "class", name: "Focus", text: "Edited.", effects: json(effects) });
    const use = {
      id: "main",
      name: "Focus",
      activation: { kind: "action" },
      targets: { side: "enemy", range: "far", count: { kind: "one" } },
      steps: [{ kind: "choose", id: "how", label: "How", timing: "beforeRoll", options: [{ id: "a", label: "A", steps: [] }] }],
    };
    const asked = featurePlan(id, "main", undefined, buildOverlay(empty({ features: [row({ uses: [use] })] })));
    expect(asked.kind === "classic" ? [] : asked.form.choose.map((c) => c.label)).toEqual(["How"]);
    const gone = buildOverlay(empty({ features: [row({ uses: [] })] }));
    expect(featurePlan(id, "main", undefined, gone).kind).toBe("classic");
    expect(serverUseOf(id, "main", gone)).toBeNull();
    expect(allyRolledUse(id, gone)).toBeNull();
  });

  it("attack mods, equipped weapons and used spells read the overlay", () => {
    const weapon = buildOverlay(
      empty({
        items: [
          { kind: "weapon", key: "thorn", mode: "beside", schemaVersion: 1, version: 1, name: "Thorn", slot: "primary", category: "physical", tier: 1, trait: "agility", range: "Melee", damage: "d8+1 phy", damageType: "physical", burden: "one-handed", feature: null },
        ],
      }),
    );
    expect(equippedWeapons({ primaryWeaponId: "hb-thorn", secondaryWeaponId: undefined })).toEqual([]);
    expect(equippedWeapons({ primaryWeaponId: "hb-thorn", secondaryWeaponId: undefined }, weapon).map((w) => w.weapon.name)).toEqual(["Thorn"]);
    const passive = { uses: [{ id: "main", name: "Thorny", activation: { kind: "passive" }, mods: [{ kind: "extraTargets", on: "attack", count: { kind: "fixed", value: 1 } }], steps: [] }] };
    const mods = buildOverlay(empty({ cards: [frenzyCopy(passive)] }));
    const sheet = { classId: "warrior", subclassId: "call-of-the-brave", subclassRank: "foundation", ancestry: { kind: "single", id: "human" }, communityId: "highborne", classState: {}, domainCards: { owned: ["frenzy"], loadout: ["frenzy"] }, effects: [] } as never;
    expect(sheetMods(sheet, NO_HOMEBREW).some((m) => m.kind === "extraTargets")).toBe(false);
    expect(sheetMods(sheet, mods).some((m) => m.kind === "extraTargets")).toBe(true);
    const spells = { uses: [{ id: "main", name: "Main", activation: { kind: "action" }, steps: [] }, { id: "blast", name: "Blast", activation: { kind: "action" }, limit: { per: "rest" }, steps: [] }] };
    const book = buildOverlay(empty({ cards: [frenzyCopy(spells, { type: "grimoire" })] }));
    expect(usedSpellLines({ featureUses: [{ key: "card:frenzy:blast", until: "rest" }] }, "frenzy", book)).toEqual(["Used: Blast - back after a rest"]);
  });
});
