// Plan backstory-assistant BS3: the Backstory page as a player, a GM and the app owner's read-only view see it, with
// convex/react faked (./fake-convex.ts applies the optimistic updates). docs/tasks/TASK-BS3-BACKSTORY-WEB.md.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TABLE_SETTING_DEFAULTS } from "@/lib/config/campaign-settings";

import type { CampaignSummary } from "../../../convex/campaigns";

vi.mock("convex/react", async () => (await import("./fake-convex")).convexReact);

const { fake, resetFake, setQuery } = await import("./fake-convex");
const { BackstoryView } = await import("@/components/backstory");
const copy = await import("@/components/backstory/copy");

const NOON = Date.UTC(2026, 11, 30, 12);

function campaign(patch: Record<string, unknown> = {}): CampaignSummary {
  return { _id: "c1", name: "Test", role: "player", isCreator: false, ownerView: false, settings: { ...TABLE_SETTING_DEFAULTS }, ...patch } as unknown as CampaignSummary;
}
const GM = { role: "gm", isCreator: true };

const conversation = (patch: Record<string, unknown> = {}) => ({
  _id: "v1",
  title: "The lost sister",
  userId: "u1",
  playerName: "Ana",
  mine: true,
  sharedWithGm: false,
  messageCount: 3,
  lastAt: NOON,
  createdAt: NOON,
  ...patch,
});
const message = (_id: string, role: "player" | "assistant", text: string, patch: Record<string, unknown> = {}) => ({
  _id,
  _creationTime: 1,
  conversationId: "v1",
  role,
  status: "done",
  text,
  createdAt: NOON,
  updatedAt: NOON,
  ...patch,
});
const refusal = (code: string) => new ConvexError({ code });

/** One conversation of the caller's: the assistant's opening, an answer and a reply (newest first, as the server sends). */
function seed(patch: Record<string, unknown> = {}) {
  resetFake({
    "features:mine": { backstory: true },
    "backstory:access": { available: true, canAsk: true, remaining: 12, budgetReached: false },
    "backstory:listConversations": { mine: [conversation()], shared: [] },
    "backstory:getConversation": conversation(),
    "backstory:listMessages": [message("m3", "assistant", "Why did she leave?"), message("m2", "player", "She had a sister."), message("m1", "assistant", "Who raised her?")],
    "backstorySummary:status": null,
    "backstoryFlags:list": [],
    "backstoryFlags:count": 0,
    ...patch,
  });
}

const show = (patch: Record<string, unknown> = {}) => render(<BackstoryView campaign={campaign(patch)} />);
const log = () => screen.getByRole("log", { name: "Conversation" });
const box = () => screen.getByRole("textbox", { name: copy.COMPOSER_LABEL });
const called = (name: string) => fake.calls.filter((c) => c.name === name).map((c) => c.args);
const click = async (element: HTMLElement) => act(async () => void fireEvent.click(element));

beforeEach(() => {
  seed();
  // jsdom has no showModal.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

describe("chat", () => {
  it("shows the messages oldest first as plain text, the count, and the disclosure", () => {
    setQuery("backstory:listMessages", [message("m2", "assistant", "**Why** <img src=x>?"), message("m1", "player", "First")]);
    show();
    expect(log().textContent).toMatch(/First.*\*\*Why\*\* <img src=x>\?/);
    expect(log().querySelector("img")).toBeNull();
    expect(screen.getByText("12 messages left today")).toBeInTheDocument();
    expect(screen.getByText(copy.DISCLOSURE)).toBeInTheDocument();
    expect(screen.getByText(copy.BACKSTORY_HELP)).toBeInTheDocument();
  });

  it("Enter sends: the message and a waiting reply show at once; Shift+Enter does not send", async () => {
    show();
    fireEvent.change(box(), { target: { value: "  They fought.  " } });
    fireEvent.keyDown(box(), { key: "Enter", shiftKey: true });
    expect(called("backstory:ask")).toEqual([]);
    await act(async () => void fireEvent.keyDown(box(), { key: "Enter" }));
    expect(called("backstory:ask")).toEqual([{ campaignId: "c1", conversationId: "v1", message: "They fought." }]);
    expect(within(log()).getByText("They fought.")).toBeInTheDocument();
    expect(within(log()).getByText(copy.THINKING)).toBeInTheDocument();
    expect(box()).toHaveValue("");
    // The server has not written the reply yet: there is nothing to stop.
    expect(screen.getByRole("button", { name: "Stop" })).toBeDisabled();
  });

  it("a refused message comes back to the box with the reason", async () => {
    fake.refuse["backstory:ask"] = refusal("LOREKEEPER_CAP_DEPLOYMENT");
    show();
    fireEvent.change(box(), { target: { value: "They fought." } });
    await click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(copy.BUDGET_REACHED)).toBeInTheDocument();
    expect(box()).toHaveValue("They fought.");
    expect(within(log()).queryByText("They fought.")).toBeNull();
  });

  it("a reply on its way can be stopped", async () => {
    setQuery("backstory:listMessages", [message("m2", "assistant", "Why did", { status: "streaming" }), message("m1", "player", "Hi")]);
    show();
    expect(screen.getByRole("article")).toHaveAttribute("aria-busy", "true");
    await click(screen.getByRole("button", { name: "Stop" }));
    expect(called("backstory:stop")).toEqual([{ campaignId: "c1", answerId: "m2" }]);
    expect(screen.getByText(copy.STOPPED)).toBeInTheDocument();
  });

  it("a failed reply shows its reason and Try again sends the same message", async () => {
    setQuery("backstory:listMessages", [message("m2", "assistant", "", { status: "error", errorCode: "BACKSTORY_TIMEOUT" }), message("m1", "player", "Hi")]);
    show();
    expect(screen.getByText("The assistant took too long to answer. Try again.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(called("backstory:ask")).toEqual([{ campaignId: "c1", conversationId: "v1", message: "Hi" }]);
  });

  it("counts characters only near the limit", () => {
    show();
    fireEvent.change(box(), { target: { value: "a".repeat(1349) } });
    expect(screen.queryByText(/ \/ 1,500/)).toBeNull();
    fireEvent.change(box(), { target: { value: "a".repeat(1400) } });
    expect(screen.getByText("1,400 / 1,500")).toBeInTheDocument();
  });

  it("a conversation that fails to load leaves the page and offers a way back", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.broken.add("backstory:getConversation");
    show();
    expect(screen.getByRole("button", { name: "Back to your conversations" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Backstory" })).toBeInTheDocument();
    vi.restoreAllMocks();
  });
});

describe("starting and limits", () => {
  it("sends nothing by itself; New conversation starts one with no message", async () => {
    seed({ "backstory:listConversations": { mine: [], shared: [] } });
    fake.results["backstory:start"] = { conversationId: "v1", answerId: "m1" };
    show();
    expect(fake.calls).toEqual([]);
    expect(screen.getByText(copy.DISCLOSURE)).toBeInTheDocument();
    const [first] = screen.getAllByRole("button", { name: copy.NEW_CONVERSATION });
    await click(first!);
    expect(called("backstory:start")).toEqual([{ campaignId: "c1" }]);
    expect(await screen.findByRole("log", { name: "Conversation" })).toBeInTheDocument();
  });

  it("says why nothing can be sent: not set up, the day's messages, the budget", () => {
    const cases = [
      [{ available: false, canAsk: false, remaining: 40, budgetReached: false }, "The backstory assistant isn't set up on this server."],
      [{ available: true, canAsk: false, remaining: 0, budgetReached: false }, "You've used today's messages. The assistant is back tomorrow."],
      [{ available: true, canAsk: false, remaining: 5, budgetReached: true }, copy.BUDGET_REACHED],
    ] as const;
    for (const [access, text] of cases) {
      seed({ "backstory:access": access });
      const view = show();
      expect(screen.getByRole("alert")).toHaveTextContent(text);
      expect(box()).toBeDisabled();
      expect(screen.getByRole("button", { name: copy.NEW_CONVERSATION })).toBeDisabled();
      expect(screen.getByRole("button", { name: copy.SAVE_SUMMARY })).toBeDisabled();
      view.unmount();
    }
  });

  it("the app owner has no count; the last message is singular", () => {
    setQuery("backstory:access", { available: true, canAsk: true, remaining: 9999, budgetReached: false });
    show();
    expect(screen.queryByText(/left today/)).toBeNull();
    act(() => setQuery("backstory:access", { available: true, canAsk: true, remaining: 1, budgetReached: false }));
    expect(screen.getByText("1 message left today")).toBeInTheDocument();
  });

  it("with the feature off nothing else is asked of the server", () => {
    resetFake({ "features:mine": { backstory: false } });
    for (const name of ["backstory:listConversations", "backstory:access"]) fake.broken.add(name);
    show();
    expect(screen.getByText(copy.FEATURE_OFF)).toBeInTheDocument();
  });
});

describe("sharing and the disclosure", () => {
  it("is off by default and flips at once; a refusal flips it back", async () => {
    show();
    const share = () => screen.getByRole("switch", { name: copy.SHARE_LABEL });
    expect(share()).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(copy.SHARE_OFF)).toBeInTheDocument();
    await click(share());
    expect(called("backstory:setSharedWithGm")).toEqual([{ campaignId: "c1", conversationId: "v1", sharedWithGm: true }]);
    expect(share()).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(copy.SHARE_ON)).toBeInTheDocument();
    fake.refuse["backstory:setSharedWithGm"] = refusal("BACKSTORY_NOT_FOUND");
    await click(share());
    await waitFor(() => expect(share()).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByText("That conversation isn't there anymore.")).toBeInTheDocument();
  });

  it("hides the disclosure while the campaign keeps the check off, and from GMs", () => {
    const off = show({ settings: { ...TABLE_SETTING_DEFAULTS, backstorySecrets: false } });
    expect(screen.queryByText(copy.DISCLOSURE)).toBeNull();
    off.unmount();
    show(GM);
    expect(screen.queryByText(copy.DISCLOSURE)).toBeNull();
    // The creator has no GM to share with.
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText(copy.ONLY_YOU)).toBeInTheDocument();
  });
});

describe("summary", () => {
  it("asks, waits, then links the journal page", async () => {
    show();
    await click(screen.getByRole("button", { name: copy.SAVE_SUMMARY }));
    expect(called("backstorySummary:request")).toEqual([{ campaignId: "c1", conversationId: "v1" }]);
    expect(screen.getByText(copy.SAVING)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.SAVE_SUMMARY })).toBeDisabled();
    act(() => setQuery("backstorySummary:status", { status: "done", at: NOON, pageId: "p1" }));
    expect(screen.getByText(copy.SAVED)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: copy.OPEN_PAGE })).toHaveAttribute("href", "/campaigns/c1/journal?tab=notes&page=p1");
    act(() => setQuery("backstorySummary:status", { status: "done", at: NOON }));
    expect(screen.queryByRole("link", { name: copy.OPEN_PAGE })).toBeNull();
    expect(screen.getByText(copy.PAGE_GONE)).toBeInTheDocument();
  });

  it("shows a refusal and a stored failure", async () => {
    fake.refuse["backstorySummary:request"] = refusal("BACKSTORY_NO_IDEAS");
    show();
    await click(screen.getByRole("button", { name: copy.SAVE_SUMMARY }));
    expect(await screen.findByText("Tell the assistant about your character first, then save a summary.")).toBeInTheDocument();
    delete fake.refuse["backstorySummary:request"];
    await click(screen.getByRole("button", { name: copy.SAVE_SUMMARY }));
    act(() => setQuery("backstorySummary:status", { status: "error", at: NOON, errorCode: "BACKSTORY_FAILED" }));
    expect(screen.getByText("The assistant couldn't answer just now. Try again.")).toBeInTheDocument();
  });
});

describe("the list", () => {
  it("renames, and deletes only after asking", async () => {
    show();
    await click(screen.getByRole("button", { name: "Options for “The lost sister”" }));
    await click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Ana's sister" } });
    await click(screen.getByRole("button", { name: "Save" }));
    expect(called("backstory:rename")).toEqual([{ campaignId: "c1", conversationId: "v1", title: "Ana's sister" }]);
    expect(screen.getByText("Ana's sister")).toBeInTheDocument();

    await click(screen.getByRole("button", { name: "Delete" }));
    expect(called("backstory:removeConversation")).toEqual([]);
    const dialog = screen.getByRole("dialog", { name: "Delete this conversation?" });
    await click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(called("backstory:removeConversation")).toEqual([{ campaignId: "c1", conversationId: "v1" }]);
    expect(screen.getByText(copy.MINE_EMPTY)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a player sees neither the shared group nor the clashes", () => {
    fake.broken.add("backstoryFlags:list");
    show();
    expect(screen.queryByText(copy.SHARED_TITLE)).toBeNull();
    expect(screen.queryByText(copy.FLAGS_TITLE)).toBeNull();
  });
});

describe("GM", () => {
  const shared = conversation({ _id: "v9", title: "A burned village", mine: false, sharedWithGm: true });
  const flag = (patch: Record<string, unknown>) => ({ _id: "f1", userId: "u1", playerName: "Ana", conversationId: "v9", sharedWithGm: true, text: "Close to the duke's secret.", createdAt: NOON, ...patch });

  it("reads a shared conversation only: no box, no summary, no switch", async () => {
    seed({ "backstory:listConversations": { mine: [], shared: [shared] }, "backstory:getConversation": shared });
    fake.broken.add("backstorySummary:status");
    show(GM);
    await click(screen.getByRole("button", { name: /A burned village/ }));
    expect(within(log()).getByText("She had a sister.")).toBeInTheDocument();
    expect(within(log()).getByText("Ana")).toBeInTheDocument();
    expect(screen.getByText(copy.READ_ONLY)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: copy.SAVE_SUMMARY })).toBeNull();
  });

  it("lists the clashes; only a shared one opens; Dismiss takes it off at once", async () => {
    seed({
      "backstory:listConversations": { mine: [], shared: [shared] },
      "backstory:getConversation": shared,
      "backstoryFlags:list": [flag({}), flag({ _id: "f2", playerName: "Marko", conversationId: "v7", sharedWithGm: false, text: "Names the hidden heir." })],
    });
    show(GM);
    const card = screen.getByRole("region", { name: copy.FLAGS_TITLE });
    expect(within(card).getByText(copy.FLAGS_HINT)).toBeInTheDocument();
    expect(within(card).getAllByRole("listitem")).toHaveLength(2);
    expect(within(card).getAllByRole("button", { name: "Open conversation" })).toHaveLength(1);
    await click(within(card).getByRole("button", { name: "Dismiss the point about Marko" }));
    expect(called("backstoryFlags:dismiss")).toEqual([{ campaignId: "c1", flagId: "f2" }]);
    expect(within(card).queryByText("Names the hidden heir.")).toBeNull();
    await click(within(card).getByRole("button", { name: "Open conversation" }));
    expect(log()).toBeInTheDocument();
  });

  it("says when the check is off, and a broken flag list leaves the page", () => {
    const view = show({ ...GM, settings: { ...TABLE_SETTING_DEFAULTS, backstorySecrets: false } });
    expect(screen.getByText(copy.FLAGS_OFF)).toBeInTheDocument();
    view.unmount();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    fake.broken.add("backstoryFlags:list");
    show(GM);
    expect(log()).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it("the app owner's read-only view writes nothing", () => {
    seed({ "backstory:listConversations": { mine: [], shared: [shared] }, "backstoryFlags:list": [flag({ sharedWithGm: false })] });
    show({ role: "gm", ownerView: true });
    expect(screen.queryByRole("button", { name: copy.NEW_CONVERSATION })).toBeNull();
    expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
  });
});
