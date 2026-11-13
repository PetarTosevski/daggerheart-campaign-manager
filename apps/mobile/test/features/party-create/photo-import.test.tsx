import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { fireEvent, waitFor, within } from "@testing-library/react-native";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { PhotoImportFlow } from "../../../src/features/party/create/photo-import/flow";
import { ReviewForm } from "../../../src/features/party/create/photo-import/review";
import type { AdvancementTick, ImportDraft } from "../../../../../src/lib/import/draft";
import { MAX_PHOTOS } from "../../../../../src/lib/import/draft";
import type { Id } from "../../../src/convex";
import { renderAsGm } from "../../harness";
import { validDraft } from "../../../../../tests/fixtures/photo-import";

// dcm-7njn: the phone's photo import review as the website's PI2 (tier grid, exact card count, card photos, flags) and
// Take photo through the device camera.

const mockPicker = {
  launchImageLibraryAsync: jest.fn<() => Promise<unknown>>(),
  launchCameraAsync: jest.fn<() => Promise<unknown>>(),
  requestCameraPermissionsAsync: jest.fn<() => Promise<unknown>>(),
};

jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: () => mockPicker.launchImageLibraryAsync(),
  launchCameraAsync: () => mockPicker.launchCameraAsync(),
  requestCameraPermissionsAsync: () => mockPicker.requestCameraPermissionsAsync(),
}));

beforeEach(() => {
  resetMotionTest();
  mockPicker.launchImageLibraryAsync.mockReset();
  mockPicker.launchCameraAsync.mockReset();
  mockPicker.requestCameraPermissionsAsync.mockReset();
});

const GM = "gm-id" as Id<"users">;

/** A level 3 Warrior (tier 2 equipment, four cards, three Experiences) with `ticks` in tier 2 (as the website's test). */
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

async function renderForm(props: Partial<Parameters<typeof ReviewForm>[0]> = {}) {
  const onSave = jest.fn();
  const screen = await renderAsGm(
    <ReviewForm
      defaultOwner={GM}
      error={null}
      hopeAndFear={false}
      initial={level3(THREE_PICKS)}
      onSave={onSave}
      owners={[{ userId: GM, name: "Gail (GM)" }]}
      saving={false}
      unmatched={[]}
      unreadable={[]}
      {...props}
    />,
  );
  const box = (name: string | RegExp) => screen.getByRole("checkbox", { name });
  const save = () => screen.getByRole("button", { name: "Save character" });
  return { screen, onSave, box, save };
}

describe("photo import review: advancements and cards", () => {
  test("a level 3 draft shows tier 2's grid; a fifth pick can't be ticked and Save waits for exactly four", async () => {
    const { screen, onSave, box, save } = await renderForm();
    const tier2 = screen.getByTestId("import-tier-2");
    expect(screen.queryByTestId("import-tier-3")).toBeNull();
    expect(within(tier2).getByText(/3 of 4 picks/)).toBeTruthy();
    expect(box("Tier 2: Character traits (box 1)")).toBeChecked();
    expect(save()).toBeDisabled();

    await fireEvent.press(box("Tier 2: Evasion"));
    expect(within(tier2).getByText(/4 of 4 picks/)).toBeTruthy();
    expect(box("Tier 2: Stress slot (box 2)")).toBeDisabled();
    expect(box("Tier 2: Character traits (box 2)")).toBeDisabled();
    expect(box("Tier 2: Evasion")).not.toBeDisabled();
    expect(save()).not.toBeDisabled();

    await fireEvent.press(save());
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ level: 3, advancementTicks: expect.arrayContaining([{ tier: 2, option: "evasion", slot: 0 }]) }),
      GM,
    );
  });

  test("domain cards stop at the level's count with 'k of n chosen', and an additional domain card tick raises it", async () => {
    const { screen, box, save } = await renderForm({ initial: level3([...THREE_PICKS, { tier: 2, option: "evasion", slot: 0 }]) });
    const cards = screen.getByTestId("import-cards");
    expect(within(cards).getByText("4 of 4 chosen")).toBeTruthy();
    expect(save()).not.toBeDisabled();
    expect(box(/^Brace/)).toBeDisabled();

    await fireEvent.press(box(/^Scramble/));
    expect(within(cards).getByText("3 of 4 chosen")).toBeTruthy();
    expect(box(/^Brace/)).not.toBeDisabled();
    expect(save()).toBeDisabled();
    await fireEvent.press(box(/^Scramble/));

    await fireEvent.press(box("Tier 2: Evasion"));
    await fireEvent.press(box("Tier 2: Additional domain card"));
    expect(within(cards).getByText(/4 of 5 chosen/)).toBeTruthy();
    expect(save()).toBeDisabled();
    await fireEvent.press(box(/^Brace/));
    expect(within(cards).getByText(/5 of 5 chosen/)).toBeTruthy();
    expect(save()).not.toBeDisabled();
  });

  test("an unsure tick is red with its note, and an unreadable traits box asks for its two traits", async () => {
    const { screen } = await renderForm({
      initial: level3([{ tier: 2, option: "traits", slot: 0 }, { tier: 2, option: "hp", slot: 0 }, { tier: 2, option: "stress", slot: 0 }]),
      unreadable: ["advancementTicks.0"],
      uncertain: ["advancementTicks.1"],
    });
    expect(screen.getByText("Not sure this box is ticked: check it against the sheet.")).toBeTruthy();
    expect(screen.getByText("Couldn't read which ones: choose two traits (0/2).")).toBeTruthy();
    const traits = screen.getByLabelText("Traits for tier 2, box 1");
    await fireEvent.press(within(traits).getByRole("button", { name: "Agility" }));
    await fireEvent.press(within(traits).getByRole("button", { name: "Strength" }));
    expect(screen.getByText("Choose the two traits this box raised (2/2).")).toBeTruthy();
    expect(within(traits).getByRole("button", { name: "Finesse" })).toBeDisabled();
  });

  test("an Experiences tick picks two Experiences, and Save waits for them", async () => {
    const { screen, save } = await renderForm({ initial: level3([...THREE_PICKS, { tier: 2, option: "experiences", slot: 0 }]) });
    const panel = screen.getByLabelText("Experiences for tier 2");
    expect(save()).toBeDisabled();
    await fireEvent.press(within(panel).getByRole("button", { name: "Sellsword" }));
    await fireEvent.press(within(panel).getByRole("button", { name: "Tavern Brawler" }));
    expect(within(panel).getByRole("button", { name: "Mountain Guide" })).toBeDisabled();
    expect(save()).not.toBeDisabled();
  });

  test("a missing achievement Experience opens as an empty row", async () => {
    const { screen, save } = await renderForm({
      initial: level3([...THREE_PICKS, { tier: 2, option: "evasion", slot: 0 }], { experiences: [{ name: "Sellsword", value: 2 }, { name: "Mountain Guide", value: 2 }] }),
    });
    expect(screen.getByLabelText("Experience 3")).toBeTruthy();
    expect(save()).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText("Experience 3"), "Tavern Brawler");
    expect(save()).not.toBeDisabled();
  });

  test("a multiclass tick opens the chooser, fills draft.multiclass and brings its domain's cards within reach", async () => {
    const tier2: AdvancementTick[] = [
      { tier: 2, option: "traits", slot: 0, targets: ["agility", "strength"] },
      { tier: 2, option: "traits", slot: 1, targets: ["finesse", "instinct"] },
      { tier: 2, option: "hp", slot: 0 },
      { tier: 2, option: "hp", slot: 1 },
      { tier: 2, option: "stress", slot: 0 },
      { tier: 2, option: "stress", slot: 1 },
    ];
    const { screen, box } = await renderForm({
      initial: validDraft({ advancementTicks: [...tier2, { tier: 3, option: "multiclass", slot: 0 }] }),
      unreadable: ["multiclass"],
    });
    expect(screen.getByText("The sheet doesn't say which class: choose the multiclass.")).toBeTruthy();
    const picker = screen.getByLabelText("Multiclass");
    await fireEvent.press(within(picker).getByRole("button", { name: "Rogue" }));
    await fireEvent.press(within(picker).getByRole("button", { name: "Midnight" }));
    await fireEvent.press(within(picker).getByRole("button", { name: "Nightwalker" }));
    expect(screen.getByText("The class this character multiclassed into.")).toBeTruthy();
    expect(box(/^Pick and Pull/)).toBeTruthy();
  });

  test("cards from card photos arrive ticked; an unsure one says to check it; an unmatched name is listed", async () => {
    const { screen, box } = await renderForm({
      initial: level3([...THREE_PICKS, { tier: 2, option: "evasion", slot: 0 }]),
      photoCards: [
        { id: "reckless", uncertain: false },
        { id: "scramble", uncertain: true },
      ],
      unmatched: [{ field: "photoCards", text: "Blade Danse" }],
    });
    expect(box(/^Reckless/)).toBeChecked();
    expect(box(/^Scramble/)).toBeChecked();
    expect(screen.getByText("From a card photo")).toBeTruthy();
    expect(screen.getByText("From a card photo, not sure of the name: check it.")).toBeTruthy();
    expect(screen.getByText("A card photo reads “Blade Danse”, which matched nothing: choose it.")).toBeTruthy();
  });
});

describe("photo import: Take photo", () => {
  function flow() {
    return <PhotoImportFlow campaignId={"campaign-1" as Id<"campaigns">} hopeAndFear={false} onClose={() => undefined} />;
  }

  test("Take photo opens the camera after permission; the shot joins the list beside chosen photos", async () => {
    mockPicker.requestCameraPermissionsAsync.mockResolvedValue({ granted: true });
    mockPicker.launchCameraAsync.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///shot.jpg" }] });
    mockPicker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///a.jpg" }] });
    const screen = await renderAsGm(flow());
    await fireEvent.press(screen.getByRole("button", { name: "Choose photos" }));
    await waitFor(() => expect(screen.getByText(`1 of ${MAX_PHOTOS} photos`)).toBeTruthy());
    await fireEvent.press(screen.getByRole("button", { name: "Take photo" }));
    await waitFor(() => expect(screen.getByText(`2 of ${MAX_PHOTOS} photos`)).toBeTruthy());
    expect(mockPicker.launchCameraAsync).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Remove photo 1" }));
    expect(screen.getByText(`1 of ${MAX_PHOTOS} photos`)).toBeTruthy();
  });

  test("a denied camera permission shows the message and keeps Choose photos", async () => {
    mockPicker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false });
    const screen = await renderAsGm(flow());
    await fireEvent.press(screen.getByRole("button", { name: "Take photo" }));
    await waitFor(() => expect(screen.getByText(/isn't allowed to use the camera/)).toBeTruthy());
    expect(mockPicker.launchCameraAsync).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Choose photos" })).not.toBeDisabled();
  });

  test("a full list disables Take photo and Choose photos", async () => {
    mockPicker.launchImageLibraryAsync.mockResolvedValue({
      canceled: false,
      assets: Array.from({ length: MAX_PHOTOS + 1 }, (_, i) => ({ uri: `file:///p${i}.jpg` })),
    });
    const screen = await renderAsGm(flow());
    await fireEvent.press(screen.getByRole("button", { name: "Choose photos" }));
    await waitFor(() => expect(screen.getByText(`${MAX_PHOTOS} of ${MAX_PHOTOS} photos`)).toBeTruthy());
    expect(screen.getByText(/1 left out/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Take photo" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Choose photos" })).toBeDisabled();
  });
});
