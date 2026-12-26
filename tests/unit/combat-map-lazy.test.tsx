// SW6: the Combat Map's first load leaves out the built-in sprite packs and the HUD's rules engine. A static import
// added back to one of these files puts hundreds of KB on it again (docs/tasks/TASK-SW6.md). Also here: how a lazy chunk
// loads, fails and is asked for again, and that a map with sprites is never shown before its art's code is there.
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lazyPart } from "@/components/combat-map/hud/ui";
import { lazyChunk, useLazyChunk } from "@/components/combat-map/lazy-chunk";
import { needsSpriteKit, useSpriteReady } from "@/components/combat-map/map-view/sprite-kit";

const gate = vi.hoisted(() => {
  let open: () => void = () => {};
  const opened = new Promise<void>((done) => {
    open = done;
  });
  return { opened, open };
});
vi.mock("@/components/combat-map/map-view/sprite-kit-parts", async () => {
  await gate.opened;
  return { spriteTraits: () => null };
});

const ROOT = join(__dirname, "..", "..");
const MAP = join(ROOT, "src/components/combat-map");
const HUD = join(MAP, "hud");

/** The module specifiers of every static (non-type) import or re-export in a source file. */
const staticImports = (source: string) => [
  ...[...source.matchAll(/^(?:import|export)\s+(?!type\b)[^;"]*?from\s+"([^"]+)";/gm)].map((m) => m[1]!),
  ...[...source.matchAll(/^import\s+"([^"]+)";/gm)].map((m) => m[1]!),
];

function resolveModule(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/") ? join(ROOT, "src", specifier.slice(2)) : specifier.startsWith(".") ? resolve(dirname(from), specifier) : null;
  if (base === null) return null;
  for (const file of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) if (/\.\w+$/.test(file) && existsSync(file)) return file;
  return null;
}

/** Every project file the entry reaches through static imports. */
function reach(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [join(ROOT, entry)];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.tsx?$/.test(file)) continue;
    for (const specifier of staticImports(readFileSync(file, "utf8"))) {
      const next = resolveModule(file, specifier);
      if (next !== null) queue.push(next);
    }
  }
  return new Set([...seen].map((f) => relative(ROOT, f)));
}

describe("what the Combat Map loads first (SW6)", () => {
  const page = reach("src/app/(gm)/campaigns/[campaignId]/combat-map/page.tsx");

  it("reaches the shell and the board (the walk works)", () => {
    expect(page).toContain("src/components/combat-map/hud/shell.tsx");
    expect(page).toContain("src/components/combat-map/map-view/map-canvas.tsx");
  });

  it.each([
    "src/lib/sprite-packs/builtin/manifest.ts",
    "src/lib/sprite-packs/catalog/index.ts",
    "src/lib/combat-map/sprites/painter.ts",
    "src/lib/srd/domain-cards.ts",
    "src/lib/srd/equipment-tiers.ts",
    "src/lib/srd/card-effects/index.ts",
    "src/lib/srd/feature-effects/index.ts",
    "src/lib/domain/characters/derived.ts",
    "src/components/combat-map/hud/rules-parts.ts",
    "src/components/combat-map/packs/screen.tsx",
    "src/lib/domain/combat-map/spec.ts",
    "src/lib/zod.ts",
  ])("leaves out %s", (file) => {
    expect(existsSync(join(ROOT, file))).toBe(true);
    expect([...page]).not.toContain(file);
  });

  it("the paint worker leaves out the sprite packs", () => {
    const worker = reach("src/lib/combat-map/paint-worker.ts");
    expect(worker).toContain("src/lib/combat-map/sprites/composite.ts");
    expect([...worker].filter((f) => f.startsWith("src/lib/sprite-packs/builtin") || f === "src/lib/sprite-packs/catalog/index.ts")).toEqual([]);
  });

  it("every HUD part's stylesheet still comes with the page", () => {
    const sheets = (readdirSync(HUD, { recursive: true }) as string[]).filter((f) => f.endsWith(".css") && f !== "responsive/tablet.css");
    expect(sheets.length).toBeGreaterThan(15);
    // tablet.css is an @import of shell.css.
    for (const sheet of sheets) expect([...page]).toContain(`src/components/combat-map/hud/${sheet}`);
  });
});

describe("lazyChunk", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const settle = () => act(async () => vi.advanceTimersByTimeAsync(0));

  it("loads once for all its readers", async () => {
    const load = vi.fn(async () => "parts");
    const chunk = lazyChunk(load);
    const a = renderHook(() => useLazyChunk(chunk));
    const b = renderHook(() => useLazyChunk(chunk));
    expect(a.result.current.status).toBe("loading");
    await settle();
    expect(a.result.current).toEqual({ status: "ready", value: "parts" });
    expect(b.result.current).toBe(a.result.current);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does not load until it is needed", async () => {
    const load = vi.fn(async () => "parts");
    const chunk = lazyChunk(load);
    const view = renderHook(({ needed }) => useLazyChunk(chunk, needed), { initialProps: { needed: false } });
    await settle();
    expect(load).not.toHaveBeenCalled();
    view.rerender({ needed: true });
    await settle();
    expect(view.result.current.status).toBe("ready");
  });

  it("retries quietly, then fails, and Try again asks for the chunk again", async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValue(new Error("offline"));
    const chunk = lazyChunk(load, [2_000]);
    function Reader() {
      const state = useLazyChunk(chunk);
      if (state.status === "failed") return <button onClick={chunk.retry}>Try again</button>;
      return <p role="status">{state.value ?? "Loading…"}</p>;
    }
    render(<Reader />);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(load).toHaveBeenCalledTimes(2);
    load.mockResolvedValue("parts");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    await settle();
    expect(load).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("status")).toHaveTextContent("parts");
  });
});

describe("lazyPart (the Dice pop-over, the stat block)", () => {
  it("keeps its props through a failure, and Try again fetches the part", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const load = vi.fn<() => Promise<(p: { who: string }) => ReactNode>>().mockRejectedValue(new Error("offline"));
      const Part = lazyPart("the dice box", load);
      render(<Part who="Moss" />);
      expect(screen.getByRole("status")).toHaveTextContent("Loading the dice box…");
      await act(async () => vi.advanceTimersByTimeAsync(20_000));
      expect(screen.getByRole("alert")).toHaveTextContent("The dice box failed to load.");
      const asked = load.mock.calls.length;
      load.mockResolvedValue(({ who }) => <p>Dice for {who}</p>);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(load).toHaveBeenCalledTimes(asked + 1);
      expect(screen.getByText("Dice for Moss")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});

describe("the sprite kit's gate", () => {
  type Layout = Exclude<Parameters<typeof useSpriteReady>[0], null | undefined>;
  const layout = (over: object = {}) => ({ _id: "m1", source: "generated", style: "classic", objects: [], areas: [], ...over }) as unknown as Layout;

  it("only maps that use sprites need the kit", () => {
    expect(needsSpriteKit(undefined)).toBe(false);
    expect(needsSpriteKit(layout())).toBe(false);
    expect(needsSpriteKit(layout({ source: "image", style: "sprites" }))).toBe(false);
    expect(needsSpriteKit(layout({ style: "sprites" }))).toBe(true);
    expect(needsSpriteKit(layout({ objects: [{ sprite: { builtin: "forest/oak-tree" } }] }))).toBe(true);
    expect(needsSpriteKit(layout({ areas: [{ texture: { builtin: "common/x" } }] }))).toBe(true);
  });

  it("holds a map with sprites back until the kit is there, keeping the same map's last picture", async () => {
    const classic = layout();
    const sprites = layout({ style: "sprites" });
    const switched = renderHook(({ l }) => useSpriteReady(l), { initialProps: { l: classic } });
    expect(switched.result.current).toEqual({ layout: classic, sprites: "ready" });
    // The GM switches the map to Sprites: the Classic picture stays.
    switched.rerender({ l: sprites });
    expect(switched.result.current).toEqual({ layout: classic, sprites: "loading" });
    // Another map with sprites: nothing of the first one is shown for it.
    const other = layout({ _id: "m2", style: "sprites" });
    switched.rerender({ l: other });
    expect(switched.result.current.layout).toBeUndefined();
    // A map that opens with sprites shows nothing (the board says "Loading the map…").
    const opened = renderHook(() => useSpriteReady(sprites));
    expect(opened.result.current).toEqual({ layout: undefined, sprites: "loading" });

    await act(async () => {
      gate.open();
      await vi.dynamicImportSettled();
    });
    expect(opened.result.current).toEqual({ layout: sprites, sprites: "ready" });
    expect(switched.result.current).toEqual({ layout: other, sprites: "ready" });
  });
});
