/**
 * The Areas tool on a Classic map (RB19, bead dcm-6p93, answer E6 "Classic maps allow textured areas"): the selected
 * area's card shows the texture picker (built-in textures and the campaign's uploaded ones), picking one sends the
 * texture intent (and its terrain class); an uploaded-image map shows no picker.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CombatMapLayout } from "../../convex/combatMaps";

const perform = vi.fn((step: unknown) => (void step, Promise.resolve()));
const queried: string[] = [];

const UPLOADED = {
  _id: "up1",
  category: "texture",
  terrain: "stone",
  name: "Hearth cobbles",
  w: 1,
  h: 1,
  light: "none",
  height: "flat",
  footprint: "none",
  px: { w: 64, h: 64 },
  url: "https://example.test/cobbles.webp",
};

vi.mock("convex/react", () => ({
  useQuery: (ref: unknown, args: unknown) => {
    if (args === "skip") return undefined;
    const name = getFunctionName(ref as never);
    queried.push(name);
    if (name === "combatMapStyle:spriteSources") return { view: "gm", sprites: [UPLOADED] };
    if (name === "combatMaps:get") return currentLayout;
    if (name === "combatMapWalls:list") return { walls: [] };
    return undefined;
  },
  useMutation: () => Object.assign(vi.fn(), { withOptimisticUpdate: () => vi.fn() }),
}));

vi.mock("@/components/combat-map/editor/editor-state", () => ({
  useEditor: () => ({ areaId: "a1", setAreaId: vi.fn(), setError: vi.fn() }),
  useEditHistory: () => ({ resolve: (id: string) => id, perform }),
}));

vi.mock("@/components/combat-map/editor/use-sprite-editing", () => ({
  useSpriteEditing: (_c: unknown, layout: CombatMapLayout) => ({
    active: layout.source !== "image" && layout.style === "sprites",
    palette: { objects: [], textures: [] },
    traitsOf: () => null,
    nameOf: () => null,
  }),
}));

const { AreaToolOptions } = await import("@/components/combat-map/editor/area-tools");

let currentLayout: CombatMapLayout;

function classic(extra: Partial<CombatMapLayout> = {}): CombatMapLayout {
  return {
    _id: "map1",
    name: "Old road",
    source: "generated",
    w: 20,
    h: 12,
    seed: 3,
    base: "grass",
    objects: [],
    areas: [{ id: "a1", terrain: "dirt", shape: "rect", x: 2, y: 2, w: 4, h: 3 }],
    cells: [],
    ...extra,
  } as unknown as CombatMapLayout;
}

function show(layout: CombatMapLayout) {
  currentLayout = layout;
  render(<AreaToolOptions campaignId={"c1" as never} layout={layout} />);
  return screen.getByTestId("combat-area-panel");
}

beforeEach(() => {
  perform.mockClear();
  queried.length = 0;
});

describe("Areas tool: textures on Classic maps (RB19)", () => {
  it("shows the texture picker with built-in and uploaded textures on a Classic map", () => {
    const panel = show(classic());
    const picker = within(panel).getByRole("group", { name: "Area texture" });
    expect(within(picker).getByRole("button", { name: "No texture" })).toHaveAttribute("aria-pressed", "true");
    expect(within(picker).getByRole("button", { name: "Hearth cobbles" })).toBeInTheDocument();
    // Built-in (common) textures too.
    expect(within(picker).getAllByRole("button").length).toBeGreaterThan(2);
    expect(queried).toContain("combatMapStyle:spriteSources");
  });

  it("picking a texture sends the texture and its terrain class in one step", () => {
    const panel = show(classic());
    fireEvent.click(within(within(panel).getByRole("group", { name: "Area texture" })).getByRole("button", { name: "Hearth cobbles" }));
    expect(perform).toHaveBeenCalledTimes(1);
    const step = perform.mock.calls[0]![0] as { items: { redo: { call: unknown } }[] };
    expect(step.items.map((i) => i.redo.call)).toEqual([
      { fn: "texture", areaId: "a1", texture: { uploaded: "up1" } },
      { fn: "terrain", areaId: "a1", terrain: "stone" },
    ]);
  });

  it("marks the area's texture as picked and no terrain button", () => {
    const panel = show(classic({ areas: [{ id: "a1", terrain: "stone", shape: "rect", x: 2, y: 2, w: 4, h: 3, texture: { uploaded: "up1" } }] } as never));
    const picker = within(panel).getByRole("group", { name: "Area texture" });
    expect(within(picker).getByRole("button", { name: "Hearth cobbles" })).toHaveAttribute("aria-pressed", "true");
    expect(within(picker).getByRole("button", { name: "No texture" })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows no picker on an uploaded-image map", () => {
    const panel = show(classic({ source: "image" } as never));
    expect(within(panel).queryByRole("group", { name: "Area texture" })).toBeNull();
    expect(queried).not.toContain("combatMapStyle:spriteSources");
  });
});
