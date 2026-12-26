import { expect, test } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { expectNoSeriousA11yViolations } from "./a11y";
import { signInAsTestGm } from "./fixtures";
import { gmAndPlayer } from "./live";
import { E2E_OWNER_EMAIL, setAppOwner } from "./owner";
import { convexAs } from "./visual/helpers";

// Plan homebrew HB16 (docs/tasks/TASK-HB16.md): the GM copies Bear as "Dire Bear", replacing it in the campaign, and changes
// the condition its Bite gives on a hit from Restrained to Vulnerable. The catalogue lists it once, as the campaign's
// version, with the book's to read. In a fight added from the book's id, the Dire Bear's Bite makes the character Vulnerable
// and not Restrained. An edit to its Difficulty reaches the running encounter with "Update numbers" (Q7 a). The player's
// reads never name it. The `homebrew` switch is turned on for everyone and left on for the other homebrew specs.

test.use({ actionTimeout: 30_000 });

const NAME = "Dire Bear";

test("a copied adversary with an edited on-hit condition is run in a fight", async ({ browser }) => {
  test.setTimeout(300_000);
  const ownerContext = await browser.newContext();
  const table = await gmAndPlayer(browser);
  try {
    const owner = await ownerContext.newPage();
    await signInAsTestGm(owner, E2E_OWNER_EMAIL);
    setAppOwner();
    // On for everyone and left on: the other homebrew specs may be running and need it (choosing it again changes nothing).
    await (await convexAs(owner)).mutation(api.features.setMode, { key: "homebrew", mode: "everyone" });

    const { gm, client, playerClient, campaignId, characterId, characterName } = table;
    await gm.setViewportSize({ width: 1440, height: 900 });
    await gm.goto(`/campaigns/${campaignId}/adversaries`);
    const list = gm.getByRole("region", { name: "Adversary list" });
    await list.getByRole("searchbox", { name: "Search adversaries" }).fill("bear");
    await list.getByRole("button", { name: /^Bear\b/ }).click();
    const detail = gm.getByRole("complementary", { name: "Stat block" });
    await detail.getByRole("button", { name: "Duplicate and edit Bear" }).click();

    // The copy replaces the original, always hits (+20) and gives another condition.
    const editor = gm.getByRole("dialog", { name: "New custom adversary" });
    await editor.getByRole("button", { name: "Replaces Bear" }).click();
    await editor.getByLabel("Name", { exact: true }).fill(NAME);
    await editor.getByLabel("Attack modifier").fill("20");
    const bite = editor.getByRole("group", { name: "Feature 2", exact: true });
    await expect(bite.getByLabel("Feature name")).toHaveValue("Bite");
    await bite.getByRole("button", { name: "Edit effect" }).click();
    const step = bite.getByTestId("hb-fx-item-[0].uses[0].steps[1]");
    await expect(step).toContainText("Restrained");
    await step.getByRole("combobox", { name: "Condition", exact: true }).selectOption({ label: "Vulnerable" });
    await expect(step).toContainText("Vulnerable");
    await expectNoSeriousA11yViolations(gm, { include: '[aria-label="Custom adversary editor"]' });
    await editor.getByRole("button", { name: "Save adversary" }).click();
    await expect(editor).toBeHidden();

    // The catalogue: once, as the campaign's version, and the original to read.
    await expect(list.getByRole("button", { name: /^Dire Bear\b/ })).toHaveCount(1);
    await expect(list.getByRole("button", { name: /^Bear\b/ })).toHaveCount(0);
    await list.getByRole("button", { name: /^Dire Bear\b/ }).click();
    const block = detail.getByRole("article", { name: `${NAME} stat block` });
    await expect(block.getByText("Homebrew", { exact: true })).toBeVisible();
    await block.getByRole("button", { name: "Read the original" }).click();
    const book = detail.getByRole("article", { name: "Bear stat block", exact: true });
    await expect(book.getByRole("heading", { name: "Bear", exact: true })).toBeVisible();
    await book.getByRole("button", { name: "Back to the campaign’s version" }).click();
    await expect(block).toBeVisible();

    // The fight, from the book's id: the campaign's version answers.
    const { encounterId } = await client.mutation(api.encounters.create, { campaignId, name: "The den", idempotencyKey: crypto.randomUUID() });
    await client.mutation(api.encounters.addAdversary, { campaignId, encounterId, source: { kind: "srd", adversaryId: "bear" }, count: 1, summoned: false, idempotencyKey: crypto.randomUUID() });
    await client.mutation(api.encounters.start, { campaignId, encounterId });
    await gm.getByRole("tab", { name: "Encounters" }).click();
    const tracker = gm.getByRole("tabpanel", { name: "Encounters" }).getByRole("region", { name: "Encounter tracker" });
    const actions = tracker.getByRole("article", { name: `${NAME} stat block` }).getByRole("region", { name: "Adversary actions" });
    await actions.getByRole("group", { name: "Targets" }).getByRole("button", { name: characterName }).click();
    await actions.getByRole("button", { name: "Use Bite" }).click();
    await expect(actions.getByRole("region", { name: "Action result" })).toContainText("Hit");
    await tracker.getByRole("button", { name: `Resolve now: ${NAME} hit ${characterName}` }).click();
    const conditions = async () => (await client.query(api.charactersReads.get, { characterId }))!.sheet.conditions;
    await expect.poll(conditions, { timeout: 30_000 }).toContain("vulnerable");
    expect(await conditions()).not.toContain("restrained");

    // An edit during the fight: the tracker offers its numbers.
    const row = (await client.query(api.customAdversaries.list, { campaignId })).find((r) => r.name === NAME)!;
    expect([row.mode, row.basedOn]).toEqual(["replace", "bear"]);
    await client.mutation(api.customAdversaries.update, { campaignId, customId: row._id, version: row.version!, patch: { difficulty: 17 } });
    const card = tracker.getByRole("article", { name: NAME, exact: true });
    await expect(card.getByText("Difficulty 14 → 17")).toBeVisible({ timeout: 30_000 });
    await card.getByRole("button", { name: `Update ${NAME}’s numbers` }).click();
    await expect(card.getByText("Difficulty 14 → 17")).toHaveCount(0);
    const view = (await client.query(api.encounters.get, { campaignId, encounterId }))!;
    expect(view.instances[0]!.stats.difficulty).toBe(17);

    // The player's homebrew holds no adversary.
    const content = JSON.stringify([await playerClient.query(api.homebrew.content, { campaignId }), await playerClient.query(api.campaigns.get, { campaignId })]);
    expect(content).not.toContain(NAME);
  } finally {
    await ownerContext.close();
    await table.close();
  }
});
