import { fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../convex/_generated/dataModel";

// Bead dcm-1awr: the custom adversary editor loads on the click that opens it. When that load fails, the button's place
// shows an error with "Try again", and the retry runs the import again (next/dynamic kept the rejected one for good).
const chunk = vi.hoisted(() => ({ failures: 0, requests: 0 }));

const ROW = {
  _id: "c1",
  _creationTime: 0,
  campaignId: "k1",
  name: "Bog Bandit",
  tier: 1,
  type: "Standard",
  description: "A road thug.",
  motives: "Rob",
  difficulty: 10,
  thresholds: { major: 5, severe: 10 },
  hp: 5,
  stress: 3,
  attack: { modifier: 1, name: "Club", range: "Melee", damage: "1d6 phy" },
  experiences: [],
  features: [],
};

vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: () => [ROW],
  useMutation: () => vi.fn(),
}));

const campaignId = "k1" as Id<"campaigns">;

/** Fresh modules with an editor chunk that fails `failures` times: every request runs the factory again. */
async function load(failures: number) {
  vi.resetModules();
  chunk.failures = failures;
  chunk.requests = 0;
  vi.doMock("@/components/adversaries/custom/editor", async (original) => {
    chunk.requests += 1;
    if (chunk.requests <= chunk.failures) throw new Error("Failed to load chunk");
    return original();
  });
  return import("@/components/adversaries/custom");
}

const scrollIntoView = vi.fn();

beforeEach(() => {
  scrollIntoView.mockClear();
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

const CASES = [
  { button: "New adversary", dialog: "New custom adversary", name: "New adversary" },
  { button: "Edit", dialog: "Edit Bog Bandit", name: "Bog Bandit" },
  { button: "Duplicate & edit", dialog: "New custom adversary", name: "Bog Bandit" },
  { button: "Duplicate and edit Acid Burrower", dialog: "New custom adversary", name: "Acid Burrower" },
];

describe("custom adversary editor, failed chunk load", () => {
  // The real editor (with the SRD table) loads in the test: slow on a busy machine.
  for (const { button, dialog, name } of CASES) {
    it(`${button}: shows an error, and Try again asks for the chunk again until the editor opens`, async () => {
      const { CustomAdversaries, DuplicateAdversary } = await load(2);
      render(
        button.startsWith("Duplicate and")
          ? createElement(DuplicateAdversary, { campaignId, adversary: { id: "acid-burrower", name: "Acid Burrower" } as never })
          : createElement(CustomAdversaries, { campaignId, selectedId: null, onSelect: () => {} }),
      );
      const opener = screen.getByRole("button", { name: button });
      expect(chunk.requests).toBe(0);

      fireEvent.click(opener);
      expect(await screen.findByRole("alert")).toHaveTextContent("The adversary editor failed to load.");
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(chunk.requests).toBe(1);

      // Still failing: the error comes back, from a second request.
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(opener).toHaveFocus();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(chunk.requests).toBe(2);

      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      const editor = await screen.findByRole("dialog", { name: dialog }, { timeout: 15_000 });
      expect(chunk.requests).toBe(3);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(within(editor).getByRole("textbox", { name: "Name" })).toHaveValue(name);
    }, 30_000);
  }
});
