import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ReviewForm } from "@/components/party/import/review";
import type { AdvancementTick, ImportDraft } from "@/lib/import/draft";

import type { Id } from "../../convex/_generated/dataModel";
import { validDraft } from "../fixtures/photo-import";

// PI2 (bug dcm-d5tz): the review's tier grid and the exact domain card count.

const GM = "gm-id" as Id<"users">;

/** A level 3 Warrior (tier 2 equipment, four cards, three Experiences) with `ticks` in tier 2. */
function level3(ticks: AdvancementTick[], overrides: Partial<ImportDraft> = {}): ImportDraft {
  return validDraft({
    level: 3,
    primaryWeaponId: "battleaxe",
    secondaryWeaponId: undefined,
    armorId: undefined,
    experiences: [
      { name: "Sellsword", value: 2 },
      { name: "Mountain Guide", value: 2 },
      { name: "Tavern Brawler", value: 2 },
    ],
    domainCards: ["get-back-up", "whirlwind", "reckless", "scramble"],
    advancementTicks: ticks,
    ...overrides,
  });
}

const THREE_PICKS: AdvancementTick[] = [
  { tier: 2, option: "traits", slot: 0, targets: ["agility", "finesse"] },
  { tier: 2, option: "hp", slot: 0 },
  { tier: 2, option: "stress", slot: 0 },
];

function renderForm(props: Partial<Parameters<typeof ReviewForm>[0]> = {}) {
  const onSave = vi.fn();
  render(
    <ReviewForm
      initial={level3(THREE_PICKS)}
      unreadable={[]}
      unmatched={[]}
      hopeAndFear={false}
      owners={[{ userId: GM, name: "Gail (GM)" }]}
      defaultOwner={GM}
      saving={false}
      error={null}
      onSave={onSave}
      {...props}
    />,
  );
  return { onSave, save: () => screen.getByRole("button", { name: "Save character" }) };
}

const box = (name: string) => screen.getByRole("checkbox", { name });
const card = (name: RegExp) => screen.getByRole("checkbox", { name });

describe("photo import review: advancements and cards", () => {
  it("shows tier 2's grid for a level 3 draft; a pick past the tier's four can't be ticked and Save waits for exactly four", () => {
    const { onSave, save } = renderForm();
    const tier2 = screen.getByRole("group", { name: "Levels 2–4 (Tier 2)" });
    expect(screen.queryByRole("group", { name: "Levels 5–7 (Tier 3)" })).toBeNull();
    expect(within(tier2).getByText(/3 of 4 picks/)).toBeInTheDocument();
    // Prefilled from the reading, the traits box with its two traits chosen.
    expect(box("Tier 2: Character traits (box 1)")).toBeChecked();
    expect(screen.getByRole("button", { name: "Agility" })).toHaveAttribute("aria-pressed", "true");
    expect(save()).toBeDisabled();

    fireEvent.click(box("Tier 2: Evasion"));
    expect(within(tier2).getByText(/4 of 4 picks/)).toBeInTheDocument();
    // Every pick is ticked: the remaining boxes are disabled, a ticked one can still be unticked.
    expect(box("Tier 2: Stress slot (box 2)")).toBeDisabled();
    expect(box("Tier 2: Character traits (box 2)")).toBeDisabled();
    expect(box("Tier 2: Evasion")).toBeEnabled();
    expect(save()).toBeEnabled();

    fireEvent.click(save());
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ level: 3, advancementTicks: expect.arrayContaining([{ tier: 2, option: "evasion", slot: 0 }]) }), GM);
  });

  it("stops the domain cards at the level's count with 'k of n chosen', and an additional domain card tick raises it", () => {
    const { save } = renderForm({ initial: level3([...THREE_PICKS, { tier: 2, option: "evasion", slot: 0 }]) });
    const cards = screen.getByRole("group", { name: "Domain cards" });
    expect(within(cards).getByText("4 of 4 chosen")).toBeInTheDocument();
    expect(save()).toBeEnabled();
    // A fifth card can't be ticked.
    expect(card(/^Brace/)).toBeDisabled();

    fireEvent.click(card(/^Scramble/));
    expect(within(cards).getByText("3 of 4 chosen")).toBeInTheDocument();
    expect(card(/^Brace/)).toBeEnabled();
    expect(save()).toBeDisabled();
    fireEvent.click(card(/^Scramble/));
    expect(save()).toBeEnabled();

    // Evasion → Additional domain card: five cards, Save waits for the fifth.
    fireEvent.click(box("Tier 2: Evasion"));
    fireEvent.click(box("Tier 2: Additional domain card"));
    expect(within(cards).getByText(/4 of 5 chosen/)).toBeInTheDocument();
    expect(save()).toBeDisabled();
    fireEvent.click(card(/^Brace/));
    expect(within(cards).getByText(/5 of 5 chosen/)).toBeInTheDocument();
    expect(save()).toBeEnabled();
  });

  it("flags an unsure tick in red and asks for an unreadable traits box's two traits", () => {
    renderForm({
      initial: level3([{ tier: 2, option: "traits", slot: 0 }, { tier: 2, option: "hp", slot: 0 }, { tier: 2, option: "stress", slot: 0 }]),
      unreadable: ["advancementTicks.0"],
      uncertain: ["advancementTicks.1"],
    });
    const hp = box("Tier 2: Hit Point slot (box 1)");
    expect(hp).toHaveAttribute("aria-invalid", "true");
    expect(hp).toHaveAccessibleDescription("Not sure this box is ticked: check it against the sheet.");
    const traits = screen.getByRole("group", { name: "Traits for tier 2, box 1" });
    expect(traits).toHaveAccessibleDescription("Couldn't read which ones: choose two traits (0/2).");
    fireEvent.click(within(traits).getByRole("button", { name: "Agility" }));
    fireEvent.click(within(traits).getByRole("button", { name: "Strength" }));
    expect(traits).toHaveAccessibleDescription("Choose the two traits this box raised (2/2).");
    // Two traits chosen: the rest wait.
    expect(within(traits).getByRole("button", { name: "Finesse" })).toBeDisabled();
  });

  it("picks the Experiences of an Experiences tick", () => {
    const { save } = renderForm({ initial: level3([...THREE_PICKS, { tier: 2, option: "experiences", slot: 0 }]) });
    const panel = screen.getByRole("group", { name: "Experiences for tier 2" });
    expect(save()).toBeDisabled();
    fireEvent.click(within(panel).getByRole("button", { name: "Sellsword" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Tavern Brawler" }));
    expect(within(panel).getByRole("button", { name: "Mountain Guide" })).toBeDisabled();
    expect(save()).toBeEnabled();
  });

  it("opens the multiclass picker under a tier 3 multiclass tick and fills draft.multiclass", () => {
    const tier2: AdvancementTick[] = [
      { tier: 2, option: "traits", slot: 0, targets: ["agility", "strength"] },
      { tier: 2, option: "traits", slot: 1, targets: ["finesse", "instinct"] },
      { tier: 2, option: "hp", slot: 0 },
      { tier: 2, option: "hp", slot: 1 },
      { tier: 2, option: "stress", slot: 0 },
      { tier: 2, option: "stress", slot: 1 },
    ];
    renderForm({ initial: validDraft({ advancementTicks: [...tier2, { tier: 3, option: "multiclass", slot: 0 }] }), unreadable: ["multiclass"] });
    const picker = screen.getByRole("group", { name: "Multiclass" });
    expect(picker).toHaveAccessibleDescription("The sheet doesn't say which class: choose the multiclass.");
    fireEvent.change(within(picker).getByLabelText("Multiclass class"), { target: { value: "rogue" } });
    fireEvent.change(within(picker).getByLabelText("Multiclass domain"), { target: { value: "midnight" } });
    fireEvent.change(within(picker).getByLabelText("Multiclass foundation card"), { target: { value: "nightwalker" } });
    expect(picker).toHaveAccessibleDescription("The class this character multiclassed into.");
    // The multiclass domain's cards come within reach (half the level, rounded down: level 5 → level 2 cards).
    expect(card(/^Pick and Pull/)).toBeInTheDocument();
  });

  it("ticks the cards read off card photos, an unsure one in red", () => {
    renderForm({
      initial: level3([...THREE_PICKS, { tier: 2, option: "evasion", slot: 0 }]),
      photoCards: [
        { id: "reckless", uncertain: false },
        { id: "scramble", uncertain: true },
      ],
      unmatched: [{ field: "photoCards", text: "Blade Danse" }],
    });
    expect(card(/^Reckless/)).toBeChecked();
    expect(card(/^Reckless/)).toHaveAccessibleDescription("From a card photo");
    const unsure = card(/^Scramble/);
    expect(unsure).toBeChecked();
    expect(unsure).toHaveAttribute("aria-invalid", "true");
    expect(unsure).toHaveAccessibleDescription("From a card photo, not sure of the name: check it.");
    expect(screen.getByText("A card photo reads “Blade Danse”, which matched nothing: choose it.")).toBeInTheDocument();
  });

  // PI3 (dcm-d5tz.3): the user's answers A1, A2 and A5 to the PI2 review questions.
  it("A1: leaves out the ticks of a tier the level no longer reaches, and brings them back when it does", () => {
    const FOUR_PICKS: AdvancementTick[] = [...THREE_PICKS, { tier: 2, option: "evasion", slot: 0 }];
    const { onSave, save } = renderForm({ initial: level3([...FOUR_PICKS, { tier: 3, option: "hp", slot: 0 }]) });
    // Level 3 doesn't reach tier 3: no tier 3 grid, and its tick doesn't block Save.
    expect(screen.queryByRole("group", { name: "Levels 5–7 (Tier 3)" })).toBeNull();
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    expect(onSave.mock.calls[0]![0].advancementTicks).toEqual(FOUR_PICKS);

    // Typing a level on the way to another ("1", then "5") loses nothing.
    const level = screen.getByLabelText("Level");
    fireEvent.change(level, { target: { value: "1" } });
    expect(screen.queryByRole("group", { name: "Levels 2–4 (Tier 2)" })).toBeNull();
    fireEvent.change(level, { target: { value: "5" } });
    expect(box("Tier 2: Evasion")).toBeChecked();
    expect(box("Tier 3: Hit Point slot (box 1)")).toBeChecked();

    // Editing the reached tiers keeps the unreached ticks too.
    fireEvent.change(level, { target: { value: "3" } });
    fireEvent.click(box("Tier 2: Evasion"));
    fireEvent.click(box("Tier 2: Evasion"));
    fireEvent.change(level, { target: { value: "5" } });
    expect(box("Tier 3: Hit Point slot (box 1)")).toBeChecked();
  });

  it("A2: leaves a card out of the class's or level's reach out of the import, and names it", () => {
    const { onSave, save } = renderForm({
      initial: level3([...THREE_PICKS, { tier: 2, option: "evasion", slot: 0 }], { domainCards: ["get-back-up", "whirlwind", "reckless", "deadly-focus"] }),
    });
    const cards = screen.getByRole("group", { name: "Domain cards" });
    // Deadly Focus is a level 4 card: not listed, not counted, named in the note.
    expect(within(cards).queryByRole("checkbox", { name: /^Deadly Focus/ })).toBeNull();
    expect(within(cards).getByText("3 of 4 chosen")).toBeInTheDocument();
    expect(cards).toHaveAccessibleDescription(/Left out, out of the class's or level's reach: Deadly Focus\./);
    expect(save()).toBeDisabled();

    fireEvent.click(card(/^Scramble/));
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    expect(onSave.mock.calls[0]![0].domainCards).toEqual(["get-back-up", "whirlwind", "reckless", "scramble"]);
  });

  it("A5: asks before removing an Experience an Experiences tick raised, then drops it from the tick", () => {
    renderForm({ initial: level3([...THREE_PICKS, { tier: 2, option: "experiences", slot: 0, targets: ["0", "2"] }]) });
    const panel = () => screen.getByRole("group", { name: "Experiences for tier 2" });
    const name = (i: number) => (screen.getByLabelText(`Experience ${i}`) as HTMLInputElement).value;

    fireEvent.click(screen.getByRole("button", { name: "Remove Experience 1" }));
    const ask = screen.getByRole("group", { name: "Remove Sellsword?" });
    expect(within(ask).getByRole("alert")).toHaveTextContent("The tier 2 Experiences advancement raised “Sellsword”.");
    expect(name(1)).toBe("Sellsword");

    // Keep: nothing changes.
    fireEvent.click(within(ask).getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("group", { name: "Remove Sellsword?" })).toBeNull();
    expect(name(1)).toBe("Sellsword");
    expect(within(panel()).getByRole("button", { name: "Sellsword" })).toHaveAttribute("aria-pressed", "true");

    // Remove anyway: gone from the list and the tick; Tavern Brawler moves up and stays chosen.
    fireEvent.click(screen.getByRole("button", { name: "Remove Experience 1" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Remove Sellsword?" })).getByRole("button", { name: "Remove anyway" }));
    expect(name(1)).toBe("Mountain Guide");
    expect(within(panel()).getByRole("button", { name: "Tavern Brawler" })).toHaveAttribute("aria-pressed", "true");
    expect(within(panel()).getByRole("button", { name: "Mountain Guide" })).toHaveAttribute("aria-pressed", "false");
    expect(panel()).toHaveAccessibleDescription("Choose the two Experiences that got +1 (1/2).");

    // An Experience no tick raised goes at once.
    fireEvent.click(screen.getByRole("button", { name: "Remove Experience 1" }));
    expect(screen.queryByRole("group", { name: /^Remove / })).toBeNull();
    expect(name(1)).toBe("Tavern Brawler");
  });
});
