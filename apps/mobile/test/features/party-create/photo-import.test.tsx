import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { fireEvent, waitFor, within } from "@testing-library/react-native";
import { ConvexError } from "convex/values";

import { resetMotionTest } from "../../theme/mock-reanimated";
import { PhotoImportFlow } from "../../../src/features/party/create/photo-import/flow";
import { ReviewForm } from "../../../src/features/party/create/photo-import/review";
import type { AdvancementTick, ImportDraft, PhotoReadResult } from "../../../../../src/lib/import/draft";
import { MAX_PHOTOS } from "../../../../../src/lib/import/draft";
import { unreachableMessage } from "../../../../../src/lib/errors/photoImport";
import { api, type Id } from "../../../src/convex";
import { fn, renderAsGm } from "../../harness";
import { buildOverlay } from "../../../../../src/lib/homebrew/overlay";
import { getDomainCard, getWeapon } from "../../../../../src/lib/srd";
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

// dcm-07u2: pronouns, mixed ancestry, secondary weapon, gold, inventory and description on the phone review, with the
// website's flags, so a flagged or unmatched value can be fixed here.
describe("photo import review: the website's remaining fields", () => {
  test("flagged pronouns, mixed ancestry, secondary weapon, gold, inventory and description can be fixed and are saved", async () => {
    const { screen, onSave, save } = await renderForm({
      initial: validDraft({
        ancestry: { kind: "mixed", first: "", second: "elf", name: "" },
        secondaryWeaponId: undefined,
        inventory: ["Torch"],
        description: "Tall",
      }),
      unreadable: ["gold.handfuls"],
      uncertain: ["pronouns", "gold.chest", "description"],
      unmatched: [
        { field: "ancestry.first", text: "Dwarfish" },
        { field: "secondaryWeaponId", text: "Shieldy" },
      ],
    });
    expect(screen.getByText("Check every field against the paper sheet. Fields in red need your input.")).toBeTruthy();
    expect(screen.getByLabelText("Gender")).toHaveDisplayValue("she/her");
    expect(screen.getAllByText("Not sure this is right: check it against the sheet.")).toHaveLength(3);
    expect(screen.getByText("Read as “Dwarfish”, which matched nothing: choose it.")).toBeTruthy();
    expect(screen.getByText("Read as “Shieldy”, which matched nothing: choose it.")).toBeTruthy();
    expect(screen.getByText("Couldn't read this: fill it in.")).toBeTruthy();
    expect(screen.getByLabelText("Handfuls of gold")).toHaveDisplayValue("");
    expect(within(screen.getByLabelText("Ancestry type")).getByRole("button", { name: "Mixed ancestry" })).toBeTruthy();
    expect(save()).toBeDisabled();

    await fireEvent.changeText(screen.getByLabelText("Gender"), "they/them");
    await fireEvent.press(within(screen.getByLabelText("First ancestry")).getByRole("button", { name: "Dwarf" }));
    await fireEvent.press(within(screen.getByLabelText("Secondary weapon")).getByRole("button", { name: "Improved Round Shield" }));
    await fireEvent.changeText(screen.getByLabelText("Handfuls of gold"), "4");
    await fireEvent.press(screen.getByRole("checkbox", { name: "Chest of gold" }));
    await fireEvent.changeText(screen.getByLabelText("Inventory (one item per line)"), "Torch\n  Rope \n\nLantern");
    await fireEvent.changeText(screen.getByLabelText("Description"), "Tall, scarred");
    expect(save()).not.toBeDisabled();
    await fireEvent.press(save());
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        pronouns: "they/them",
        ancestry: { kind: "mixed", first: "dwarf", second: "elf", name: "" },
        secondaryWeaponId: "improved-round-shield",
        gold: { handfuls: 4, bags: 1, chest: true },
        inventory: ["Torch", "Rope", "Lantern"],
        description: "Tall, scarred",
      }),
      GM,
    );
  });

  test("None clears the secondary weapon and armor, and the ancestry type switches between single and mixed", async () => {
    const { screen, onSave, save } = await renderForm({ initial: validDraft() });
    await fireEvent.press(within(screen.getByLabelText("Secondary weapon")).getByRole("button", { name: "None" }));
    await fireEvent.press(within(screen.getByLabelText("Armor")).getByRole("button", { name: "None" }));
    await fireEvent.press(within(screen.getByLabelText("Ancestry type")).getByRole("button", { name: "Mixed ancestry" }));
    expect(screen.getByLabelText("First ancestry")).toBeTruthy();
    expect(save()).toBeDisabled();
    await fireEvent.press(within(screen.getByLabelText("Ancestry type")).getByRole("button", { name: "Single ancestry" }));
    await fireEvent.press(within(screen.getByLabelText("Ancestry")).getByRole("button", { name: "Dwarf" }));
    await fireEvent.press(save());
    const saved = onSave.mock.calls[0]?.[0] as ImportDraft;
    expect(saved.ancestry).toEqual({ kind: "single", id: "dwarf" });
    expect(saved).not.toHaveProperty("secondaryWeaponId");
    expect(saved).not.toHaveProperty("armorId");
  });

  // dcm-q7gs (answer L1): switching the ancestry type keeps the ancestry already picked.
  test("Single -> Mixed keeps the single ancestry as the first pick", async () => {
    const { screen, onSave, save } = await renderForm({ initial: validDraft({ ancestry: { kind: "single", id: "dwarf" } }) });
    await fireEvent.press(within(screen.getByLabelText("Ancestry type")).getByRole("button", { name: "Mixed ancestry" }));
    await fireEvent.press(within(screen.getByLabelText("Second ancestry")).getByRole("button", { name: "Elf" }));
    await fireEvent.press(save());
    const saved = onSave.mock.calls[0]?.[0] as ImportDraft;
    expect(saved.ancestry).toEqual({ kind: "mixed", first: "dwarf", second: "elf", name: "" });
  });

  test("Mixed -> Single keeps the first pick", async () => {
    const { screen, onSave, save } = await renderForm({
      initial: validDraft({ ancestry: { kind: "mixed", first: "elf", second: "dwarf", name: "" } }),
    });
    await fireEvent.press(within(screen.getByLabelText("Ancestry type")).getByRole("button", { name: "Single ancestry" }));
    await fireEvent.press(save());
    const saved = onSave.mock.calls[0]?.[0] as ImportDraft;
    expect(saved.ancestry).toEqual({ kind: "single", id: "elf" });
  });
});

// dcm-5k8f: PS2 on the phone. An unreachable importer keeps the photos and offers Try again (read again, no upload).
describe("photo import: importer can't be reached", () => {
  const readResult: PhotoReadResult = {
    draft: validDraft({ name: "" }),
    unreadable: ["name"],
    uncertain: [],
    unmatched: [],
    blank: true,
    photos: [{ kind: "sheet" }],
    photoCards: [],
  };

  test("the reason shows, Try again reads again without uploading, and a blank read says so", async () => {
    mockPicker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///a.jpg" }] });
    const realFetch = global.fetch;
    const fetchMock = jest.fn(async (url: unknown) =>
      url === "file:///a.jpg"
        ? ({ blob: async () => ({ type: "image/jpeg" }) } as unknown as Response)
        : ({ ok: true, json: async () => ({ storageId: "storage-1" }) } as unknown as Response),
    );
    global.fetch = fetchMock;
    let reads = 0;
    const read = jest.fn(() => {
      reads += 1;
      if (reads === 1) {
        throw new ConvexError({ code: "PHOTO_IMPORT_UNREACHABLE", reason: "overloaded", message: unreachableMessage("overloaded") });
      }
      return readResult;
    });
    const uploadUrl = jest.fn(() => "https://upload.example/1");
    const discard = jest.fn(async () => null);
    try {
      const screen = await renderAsGm(
        <PhotoImportFlow campaignId={"campaign-1" as Id<"campaigns">} hopeAndFear={false} onClose={() => undefined} />,
        {
          mutations: {
            [fn(api.photoImport.uploadUrl)]: uploadUrl,
            [fn(api.photoImport.claim)]: () => ({ ok: true }),
            [fn(api.photoImport.discard)]: discard,
          },
          actions: { [fn(api.photoImport.read)]: read },
        },
      );
      await fireEvent.press(screen.getByRole("button", { name: "Choose photos" }));
      await waitFor(() => expect(screen.getByText(`1 of ${MAX_PHOTOS} photos`)).toBeTruthy());
      await fireEvent.press(screen.getByRole("button", { name: "Read photos" }));
      await waitFor(() => expect(screen.getByText("Importer can't be reached: the API is overloaded.")).toBeTruthy());
      expect(screen.queryByRole("button", { name: "Read photos" })).toBeNull();
      // The photos were kept: only the discard before the upload ran.
      expect(discard).toHaveBeenCalledTimes(1);
      expect(uploadUrl).toHaveBeenCalledTimes(1);

      await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.getByText("Claude couldn’t read anything from these photos. Fill in the sheet by hand.")).toBeTruthy());
      expect(read).toHaveBeenCalledTimes(2);
      expect(uploadUrl).toHaveBeenCalledTimes(1);
      expect(discard).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Couldn't read this: fill it in.")).toBeTruthy();
    } finally {
      global.fetch = realFetch;
    }
  });

  test("removing a photo after an unreachable read discards the kept photos and brings back Read photos", async () => {
    mockPicker.launchImageLibraryAsync.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///a.jpg" }, { uri: "file:///b.jpg" }] });
    const realFetch = global.fetch;
    global.fetch = jest.fn(async (url: unknown) =>
      typeof url === "string" && url.startsWith("file://")
        ? ({ blob: async () => ({ type: "image/jpeg" }) } as unknown as Response)
        : ({ ok: true, json: async () => ({ storageId: "storage-1" }) } as unknown as Response),
    );
    const discard = jest.fn(async () => null);
    try {
      const screen = await renderAsGm(
        <PhotoImportFlow campaignId={"campaign-1" as Id<"campaigns">} hopeAndFear={false} onClose={() => undefined} />,
        {
          mutations: {
            [fn(api.photoImport.uploadUrl)]: () => "https://upload.example/1",
            [fn(api.photoImport.claim)]: () => ({ ok: true }),
            [fn(api.photoImport.discard)]: discard,
          },
          actions: {
            [fn(api.photoImport.read)]: () => {
              throw new ConvexError({ code: "PHOTO_IMPORT_UNREACHABLE", reason: "timeout", message: unreachableMessage("timeout") });
            },
          },
        },
      );
      await fireEvent.press(screen.getByRole("button", { name: "Choose photos" }));
      await waitFor(() => expect(screen.getByText(`2 of ${MAX_PHOTOS} photos`)).toBeTruthy());
      await fireEvent.press(screen.getByRole("button", { name: "Read photos" }));
      await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy());
      expect(screen.getByText("Importer can't be reached: the request timed out.")).toBeTruthy();
      expect(discard).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByRole("button", { name: "Remove photo 2" }));
      expect(discard).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("button", { name: "Read photos" })).toBeTruthy();
    } finally {
      global.fetch = realFetch;
    }
  });
});

// Plan homebrew HB20: the campaign's homebrew is offered, marked; an ambiguous name asks to choose.
describe("photo import review: homebrew", () => {
  const base = { schemaVersion: 1, version: 1 } as const;
  const card = getDomainCard("reckless")!;
  const sword = getWeapon("advanced-broadsword")!;
  const cardRow = { ...base, name: card.name, domain: card.domain, level: card.level, type: card.type, recallCost: card.recallCost, text: "Campaign text.", basedOn: card.id };
  const overlay = buildOverlay({
    cards: [
      { ...cardRow, key: "reckless", mode: "beside" },
      { ...cardRow, key: "gone", mode: "beside", name: "Gone Card", archivedAt: 1 },
    ],
    features: [],
    items: [
      {
        ...base,
        kind: "weapon",
        key: "sword",
        mode: "beside",
        basedOn: sword.id,
        name: sword.name,
        slot: sword.slot,
        category: sword.category,
        tier: sword.tier,
        trait: sword.trait,
        range: sword.range,
        damage: sword.damage,
        damageType: sword.damageType,
        burden: sword.burden,
        feature: null,
      },
    ],
  });

  test("live entries are offered with their mark, archived ones are not; a shared name asks to choose", async () => {
    const { screen, onSave, save } = await renderForm({ initial: validDraft(), overlay, uncertain: ["primaryWeaponId"] });
    expect(screen.getByRole("checkbox", { name: /^Reckless · Homebrew/ })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /^Gone Card/ })).toBeNull();
    expect(screen.getByText(/more than one “Advanced Broadsword”, and one is homebrew/)).toBeTruthy();
    await fireEvent.press(within(screen.getByLabelText("Primary weapon")).getByRole("button", { name: "Advanced Broadsword · Homebrew" }));
    await fireEvent.press(save());
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ primaryWeaponId: "hb-sword" }), GM);
  });
});
