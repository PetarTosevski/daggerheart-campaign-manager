import { expect as baseExpect, test, type Page } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { fromSrd } from "../../src/lib/adversaries/custom";
import { homebrewFeatureId } from "../../src/lib/homebrew/ids";
import { getArmor } from "../../src/lib/srd/equipment-index";
import { ADVERSARIES } from "../../src/lib/srd/adversaries";
import { signInAsTestGm } from "./fixtures";
import { hudScene } from "./hud/helpers";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { convexAs } from "./visual/helpers";

// Plan homebrew HB21 (docs/tasks/TASK-HB21.md): the whole flow in two browsers during a live session (user answer Q3 a:
// edits are allowed in a session and apply at once). The player has their sheet open in one tab and the Combat Map in
// another; the GM edits a card and an armor in the Homebrew library, a given feature and an adversary. Without a reload
// the hand, the loadout, the armor and the Evasion follow, and the GM's open tracker offers the adversary's new numbers.
// A before-roll question already open on the player's screen loses its answer when the GM removes that use; Pass closes it.
// The `homebrew` switch is turned on for everyone and left on for the other homebrew specs.

test.use({ actionTimeout: 30_000 });
const expect = baseExpect.configure({ timeout: 30_000 });

const CARD = "Vicious Entangle";
const CARD_TEXT = "Homebrew: thorned vines hold a target within Far range until dawn.";
const FEATURE = "River Stance";

const fixed = (value: number) => ({ kind: "fixed", value });
const key = () => crypto.randomUUID();

/** River Stance: a bonus to Evasion and, while `answer`, a reaction before an attack on its holder is rolled. */
const stance = (featureId: string, evasion: number, answer: boolean) =>
  JSON.stringify({
    featureId,
    source: "community",
    owner: "homebrew",
    uses: [
      { id: "main", name: FEATURE, activation: { kind: "passive" }, steps: [], mods: [{ kind: "stat", stat: "evasion", delta: fixed(evasion) }] },
      ...(answer ? [{ id: "brace", name: "Brace", activation: { kind: "reaction", trigger: { kind: "whenAttacked", stage: "targeted" } }, steps: [{ kind: "clear", to: "self", track: "stress", amount: fixed(1) }] }] : []),
    ],
  });

const handCard = (page: Page) => page.getByTestId("hud-hand").getByTestId("hud-hand-card").filter({ has: page.getByRole("heading", { name: CARD, exact: true }) }).getByTestId("combat-hand-card");

test("edits in a live session reach the player's open sheet and hand, and an open question on a removed use can be passed", async ({ browser }) => {
  test.setTimeout(420_000);
  const ownerContext = await browser.newContext();
  const s = await hudScene(browser);
  try {
    const owner = await ownerContext.newPage();
    await signInAsTestGm(owner, E2E_OWNER_EMAIL);
    setAppOwner();
    // On for everyone and left on: the other homebrew specs may be running and need it (choosing it again changes nothing).
    await (await convexAs(owner)).mutation(api.features.setMode, { key: "homebrew", mode: "everyone" });

    const { gm, player, campaignId, characterId, client, playerClient, enemies } = s;
    await client.mutation(api.sessions.start, { campaignId, idempotencyKey: key() });
    const armor = getArmor((await client.query(api.charactersReads.get, { characterId }))!.sheet.armorId!)!;

    // The player: the sheet in one tab, the Combat Map in another. The GM: the tracker, and the library in a second tab.
    await player.setViewportSize({ width: 1440, height: 900 });
    await player.goto(`/campaigns/${campaignId}/party/${characterId}`);
    const evasion = player.getByTestId("evasion");
    await expect(evasion).toBeVisible();
    const start = Number(await evasion.textContent());
    const armorBox = player.getByRole("region", { name: "Active Armor" });
    await expect(armorBox.getByText("Base score").locator("..")).toContainText(String(armor.baseScore));
    const map = await player.context().newPage();
    await map.setViewportSize({ width: 1440, height: 900 });
    await map.goto(s.url);
    await expect(handCard(map)).toBeVisible();
    await expect(handCard(map)).not.toHaveAttribute("data-homebrew", "true");
    const library = await gm.context().newPage();
    await library.setViewportSize({ width: 1280, height: 900 });
    await library.goto(`/campaigns/${campaignId}/homebrew`);

    // ---- A card: the hand on the map shows the campaign's text.
    await library.getByLabel("Find a card").fill("Vicious");
    await library.getByRole("button", { name: `Copy ${CARD}` }).click();
    const cardEditor = library.getByTestId("homebrew-card-editor");
    await expect(cardEditor).toContainText("Version 1");
    await cardEditor.getByLabel("Card text").fill(CARD_TEXT);
    await cardEditor.getByRole("button", { name: "Save text" }).click();
    await expect(cardEditor).toContainText("Version 2");
    await expect(handCard(map)).toHaveAttribute("data-homebrew", "true");
    await expect(handCard(map)).toContainText(CARD_TEXT);

    // ---- An item: the armor the player wears.
    await library.getByRole("group", { name: "Homebrew types" }).getByRole("button", { name: /^Items/ }).click();
    const copy = library.locator("section", { has: library.getByRole("heading", { name: "Copy an item" }) });
    await copy.getByRole("group", { name: "Kind of item to copy" }).getByRole("button", { name: "Armor" }).click();
    await copy.getByLabel("Find an item").fill(armor.name);
    await copy.getByRole("button", { name: `Copy ${armor.name}`, exact: true }).click();
    const itemEditor = library.getByTestId("homebrew-item-editor");
    await itemEditor.getByRole("group", { name: "Item details" }).getByLabel("Base Armor Score").fill("9");
    await itemEditor.getByRole("button", { name: "Save item details" }).click();
    await expect(itemEditor).toContainText("Version 2");
    await expect(armorBox.getByText("Base score").locator("..")).toContainText("9");

    // ---- A feature: given to the player's character, then its number edited.
    const made = await client.mutation(api.homebrewFeatures.createNew, { campaignId, source: "community", name: FEATURE, text: "You move with the current.", idempotencyKey: key() });
    const featureId = homebrewFeatureId("community", made.key);
    const v2 = await client.mutation(api.homebrewFeatures.update, { campaignId, entryId: made.entryId, version: 1, change: { field: "effects", value: stance(featureId, 1, true) } });
    await client.mutation(api.homebrewFeatures.give, { campaignId, featureId, characterId, idempotencyKey: key() });
    await expect(evasion).toHaveText(String(start + 1));
    const v3 = await client.mutation(api.homebrewFeatures.update, { campaignId, entryId: made.entryId, version: v2.version, change: { field: "effects", value: stance(featureId, 3, true) } });
    await expect(evasion).toHaveText(String(start + 3));

    // The loadout on the sheet shows the edited card too.
    await player.getByRole("tab", { name: "Domains", exact: true }).click();
    await expect(player.getByRole("list", { name: "Loadout cards" }).getByRole("article", { name: CARD })).toContainText(CARD_TEXT);

    // ---- An adversary in the running fight: the GM's open tracker offers its new numbers; the player's reads hold none of it.
    await gm.setViewportSize({ width: 1440, height: 900 });
    await gm.goto(`/campaigns/${campaignId}/adversaries`);
    await gm.getByRole("tab", { name: "Encounters" }).click();
    const card = gm.getByRole("region", { name: "Encounter tracker" }).getByRole("article", { name: enemies.lieutenant.name, exact: true });
    await expect(card).toBeVisible();
    const book = ADVERSARIES.find((a) => a.id === "jagged-knife-lieutenant")!;
    const { basedOn, ...lieutenant } = fromSrd(book);
    const { customId } = await client.mutation(api.customAdversaries.create, { campaignId, adversary: { ...lieutenant, name: "Knife Queen" }, basedOn, mode: "replace", idempotencyKey: key() });
    await client.mutation(api.customAdversaries.update, { campaignId, customId, version: 1, patch: { difficulty: 19 } });
    await expect(card.getByText(`Difficulty ${book.difficulty} → 19`)).toBeVisible();
    expect(JSON.stringify(await playerClient.query(api.homebrew.content, { campaignId }))).not.toContain("Knife Queen");
    await expect(player.locator("body")).not.toContainText("Knife Queen");

    // ---- A question on a use the GM then removes: the Bandit steps next to Moss and attacks; Brace waits for the player.
    const instances = (await client.query(api.combatTokensReads.list, { campaignId, mapId: s.mapId })).filter((t) => t.instanceId);
    const bandit = instances.find((t) => t._id === enemies.bandit.tokenId)!;
    await client.mutation(api.combatTokens.move, { campaignId, tokenId: bandit._id, x: 6, y: 10 });
    const attack = (spendFear?: number) => client.mutation(api.adversaryActions.attack, { campaignId, instanceId: bandit.instanceId!, targets: [characterId], ...(spendFear === undefined ? {} : { spendFear }), idempotencyKey: key() });
    let held = await attack();
    if (held.status === "confirmFear") held = await attack(held.fear);
    expect(held.status).toBe("resolved");
    expect(held.status === "resolved" && held.held).toBeTruthy();
    // The player was left on Domains above; the sheet asks on every page (dcm-zh1h).
    await expect(player.getByRole("tab", { name: "Domains", exact: true })).toHaveAttribute("aria-selected", "true");
    const question = player.getByRole("region", { name: /^Before the roll: .* attacks Moss$/ });
    await expect(question.getByRole("button", { name: `Use ${FEATURE}` })).toBeVisible();
    await client.mutation(api.homebrewFeatures.update, { campaignId, entryId: made.entryId, version: v3.version, change: { field: "effects", value: stance(featureId, 3, false) } });
    await expect(question.getByRole("button", { name: `Use ${FEATURE}` })).toHaveCount(0);
    await question.getByRole("button", { name: "Pass" }).click();
    await expect(question).toHaveCount(0);
    // The attack went on: no question is held any more, and nothing was paid for the removed use.
    await expect.poll(async () => (await playerClient.query(api.adversaryActionsReads.pending, { campaignId, characterId })).filter((v) => v.preRoll === true).length).toBe(0);
  } finally {
    await ownerContext.close();
    await s.close();
  }
});
