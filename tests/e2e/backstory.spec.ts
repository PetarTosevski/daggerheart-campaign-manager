import { expect as baseExpect, test, type Page } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import { expectNoSeriousA11yViolations, expectTouchTargets } from "./a11y";
import { gmAndPlayer } from "./live";
import { expectNoHorizontalScroll } from "./visual/helpers";
import { emulateTouch, rootZoom } from "./zoom";

// Plan backstory-assistant BS3 (docs/tasks/TASK-BS3-BACKSTORY-WEB.md), with the e2e fake model (`pnpm e2e:setup` turns
// LOREKEEPER_FAKE_MODEL on): its talker always answers with one question, its summary with two lines, and its checker
// writes a flag for a message that holds FLAGME.

test.describe.configure({ timeout: 240_000 });
const expect = baseExpect.configure({ timeout: 20_000 });

const SHOTS = "test-results/visual/BS3";
const REPLY = "Who taught your character the skill they are proudest of";
const LINK = /^Need help planning a backstory\?/;

const next = (page: Page) => page.getByRole("button", { name: /^Next:/ }).click();

/** The wizard with a Guardian, up to the Background step. */
async function toBackgroundStep(page: Page) {
  await page.getByRole("radio", { name: /^Guardian/ }).check();
  await page.getByRole("radio", { name: "Stalwart", exact: true }).check();
  await next(page);
  await page.getByRole("radio", { name: "Dwarf", exact: true }).check();
  await page.getByRole("radio", { name: "Ridgeborne", exact: true }).check();
  await next(page);
  await page.getByRole("button", { name: "Use suggested" }).click();
  await next(page);
  await page.getByLabel("Character name").fill("Brakka");
  await page.getByLabel("Gender", { exact: true }).fill("they/them");
  await next(page);
  await page.getByRole("button", { name: "Use suggested loadout" }).click();
  await page.getByRole("radio", { name: /Minor Health Potion/ }).check();
  await page.getByRole("group", { name: "Class item" }).getByRole("radio", { name: /totem from your mentor/i }).check();
  await next(page);
}

function backstory(page: Page) {
  const chat = page.getByRole("region", { name: "Backstory", exact: true });
  const log = chat.getByRole("log", { name: "Conversation" });
  return {
    chat,
    log,
    replies: log.getByRole("article", { name: "The assistant's reply" }).filter({ hasText: REPLY }),
    box: chat.getByRole("textbox", { name: "Your message" }),
    send: chat.getByRole("button", { name: "Send" }),
    list: page.getByRole("complementary", { name: /^Conversations/ }),
    clashes: page.getByRole("region", { name: "Clashes with your notes" }),
  };
}

test("a player plans a backstory from the wizard, shares it, and only the GM hears of a clash", async ({ browser }) => {
  const table = await gmAndPlayer(browser);
  try {
    const { gm, player, campaignId, characterId, client } = table;

    // The sheet's owner has the link by the background questions; the GM, who edits the sheet too, does not.
    await player.goto(`/campaigns/${campaignId}/party/${characterId}`);
    await player.getByRole("tab", { name: "Story & Advancement" }).click();
    await expect(player.getByRole("link", { name: LINK })).toHaveAttribute("href", `/campaigns/${campaignId}/backstory`);
    await gm.goto(`/campaigns/${campaignId}/party/${characterId}`);
    await gm.getByRole("tab", { name: "Story & Advancement" }).click();
    await expect(gm.getByText("Answer the following background questions or make your own.")).toBeVisible();
    await expect(gm.getByRole("link", { name: LINK })).toHaveCount(0);

    // The player has no character now, so the wizard is theirs to use. Its link opens a new tab and the wizard stays.
    const { gm: creator } = await client.query(api.members.roster, { campaignId });
    await client.mutation(api.characters.assignOwner, { characterId, ownerId: creator.userId });
    await player.goto(`/campaigns/${campaignId}/party/new`);
    await toBackgroundStep(player);
    await player.screenshot({ path: `${SHOTS}/wizard-link-1280.png` });
    const [page] = await Promise.all([player.context().waitForEvent("page"), player.getByRole("link", { name: LINK }).click()]);
    await expect(page).toHaveURL(`/campaigns/${campaignId}/backstory`);
    await expect(player.getByRole("heading", { level: 2, name: "Background" })).toBeVisible();

    // Nothing starts by itself. New conversation: the assistant speaks first.
    const mine = backstory(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.getByRole("heading", { level: 1, name: "Backstory" })).toBeVisible();
    await expect(page.getByText("No conversations yet.")).toBeVisible();
    await expect(mine.list.getByRole("button", { name: "New conversation" })).toBeEnabled();
    await page.screenshot({ path: `${SHOTS}/empty-player-1280.png` });
    await mine.list.getByRole("button", { name: "New conversation" }).click();
    await expect(mine.replies).toHaveCount(1);
    await expect(mine.send).toBeEnabled();

    // Enter sends; the reply comes. The words clash with a secret, and the player hears nothing of it.
    await mine.box.fill("My character left home after a fight. FLAGME");
    await mine.box.press("Enter");
    await expect(mine.log.getByText("My character left home after a fight. FLAGME")).toBeVisible();
    await expect(mine.replies).toHaveCount(2);
    await expect(mine.send).toBeEnabled();
    await expect(mine.clashes).toHaveCount(0);
    await expect(page.getByText(/close to one of your secrets/)).toHaveCount(0);
    await expect(mine.chat.getByText("If an idea clashes with something only the GM knows, the GM is told about that one point.")).toBeVisible();

    // The GM reads the point, but the conversation is private: it is neither listed nor opened from the point.
    await gm.goto(`/campaigns/${campaignId}/backstory`);
    const theirs = backstory(gm);
    await expect(theirs.clashes.getByText("This player's story comes close to one of your secrets.")).toBeVisible();
    await expect(theirs.list.getByText("No player shares a conversation with you.")).toBeVisible();
    await expect(theirs.clashes.getByRole("button", { name: "Open conversation" })).toHaveCount(0);
    await expect(gm.getByRole("navigation", { name: "Campaign sections" }).getByRole("link", { name: /^Backstory/ })).toContainText("1");

    // Shared, it appears for the GM live, read only.
    await mine.chat.getByRole("switch", { name: "Share with the GM" }).click();
    await expect(mine.chat.getByText("Your GM and co-GMs can read this conversation.")).toBeVisible();
    await theirs.clashes.getByRole("button", { name: "Open conversation" }).click();
    await expect(theirs.log.getByText("My character left home after a fight. FLAGME")).toBeVisible();
    await expect(theirs.replies).toHaveCount(2);
    await expect(theirs.box).toHaveCount(0);
    await gm.setViewportSize({ width: 1280, height: 900 });
    await gm.screenshot({ path: `${SHOTS}/shared-gm-1280.png` });
    await expectNoSeriousA11yViolations(gm);

    // Save summary ends as a page of the player's journal.
    await mine.chat.getByRole("button", { name: "Save summary" }).click();
    await expect(mine.chat.getByText("Saved to your journal")).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/chat-player-1280.png` });
    await expectNoSeriousA11yViolations(page);

    // Phones: the list and the options fold; everything fits and is big enough to touch.
    for (const [who, view, screen] of [
      ["player", mine, page],
      ["gm", theirs, gm],
    ] as const) {
      await emulateTouch(screen);
      await screen.setViewportSize({ width: 390, height: 844 });
      const fold = view.list.getByRole("button", { name: /^Conversations/ });
      await expect(fold).toHaveAttribute("aria-expanded", "false");
      await expectNoHorizontalScroll(screen);
      // Viewport shots: a full-page one drops the touch emulation, and with it the phone's zoom.
      expect(await rootZoom(screen)).toBeCloseTo(1, 2);
      await screen.screenshot({ path: `${SHOTS}/chat-${who}-390.png` });
      await fold.click();
      await expect(view.list.getByRole("heading", { name: "Your conversations" })).toBeVisible();
      await screen.screenshot({ path: `${SHOTS}/list-${who}-390.png` });
      await expectTouchTargets(view.list.getByRole("button"));
      expect(await rootZoom(screen)).toBeCloseTo(1, 2);
      await fold.click();
    }
    await mine.chat.getByRole("button", { name: "Shared with the GM · Options" }).click();
    await page.screenshot({ path: `${SHOTS}/options-player-390.png` });
    await expectTouchTargets(mine.chat.getByRole("button"));
    await expectTouchTargets(mine.chat.getByRole("switch"));
    await expectNoSeriousA11yViolations(page);

    // Opened on a phone, a conversation shows its end, with Send clear of the floating Lorekeeper button.
    await page.reload();
    await expect(mine.replies).toHaveCount(2);
    await expect(mine.send).toBeInViewport({ ratio: 1 });
    await expect
      .poll(async () => {
        const pill = await page.getByRole("button", { name: "Ask the Lorekeeper" }).boundingBox();
        const composer = await mine.box.boundingBox();
        const send = await mine.send.boundingBox();
        return pill && composer && send ? Math.max(composer.y + composer.height, send.y + send.height) <= pill.y : false;
      })
      .toBe(true);
    await page.screenshot({ path: `${SHOTS}/opened-player-390.png` });
    await mine.chat.getByRole("button", { name: "Shared with the GM · Options" }).click();

    // The saved page opens in the journal with the summary's lines.
    await mine.chat.getByRole("link", { name: "Open the page" }).click();
    await expect(page.getByText("Left home without saying goodbye.")).toBeVisible();

    // The GM clears the point.
    await theirs.list.getByRole("button", { name: /^Conversations/ }).click();
    await theirs.clashes.getByRole("button", { name: /^Dismiss the point about/ }).click();
    await expect(theirs.clashes.getByText("No clashes to look at.")).toBeVisible();
  } finally {
    await table.close();
  }
});

test("the campaign's switch turns the check off, and a player renames and deletes a conversation", async ({ browser }) => {
  const table = await gmAndPlayer(browser);
  try {
    const { gm, player, campaignId } = table;
    await gm.goto(`/campaigns/${campaignId}?settings=lorekeeper`);
    const check = gm.getByRole("switch", { name: "Backstory: check ideas against my private notes" });
    await expect(check).toHaveAttribute("aria-checked", "true");
    await check.click();
    await expect(check).toHaveAttribute("aria-checked", "false");
    await check.scrollIntoViewIfNeeded();
    await gm.screenshot({ path: `${SHOTS}/settings-gm-1280.png` });

    await player.goto(`/campaigns/${campaignId}/backstory`);
    const mine = backstory(player);
    await mine.list.getByRole("button", { name: "New conversation" }).click();
    await expect(mine.replies).toHaveCount(1);
    await expect(player.getByText(/the GM is told about that one point/)).toHaveCount(0);

    await mine.list.getByRole("button", { name: "Options for “New backstory”" }).click();
    await mine.list.getByRole("button", { name: "Rename" }).click();
    const rename = player.getByRole("dialog", { name: "Rename this conversation" });
    await rename.getByLabel("Title").fill("The river town");
    await rename.getByRole("button", { name: "Save" }).click();
    await expect(rename).toHaveCount(0);
    await expect(mine.list.getByRole("button", { name: /^The river town/ })).toBeVisible();

    await mine.list.getByRole("button", { name: "Delete" }).click();
    const remove = player.getByRole("dialog", { name: "Delete this conversation?" });
    await remove.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(remove).toHaveCount(0);
    await expect(player.getByText("No conversations yet.")).toBeVisible();
    await expect(player.getByRole("alert").filter({ hasText: /./ })).toHaveCount(0);
  } finally {
    await table.close();
  }
});
