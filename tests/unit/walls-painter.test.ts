import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { paintWalls, wallBounds, WALL_MARGIN, type PaintWall, type WallLook } from "../../src/lib/combat-map/walls-painter";

// Plan map-editor, tracer ME7: drawn walls on the website (Classic, Sprites, image maps). jsdom has no canvas, so the
// "visual snapshot" of each wall kind is the painter's call log (every call and property set, in order, numbers
// rounded to 1/1000 px): pinned per kind and look at k = 1 (48 px squares) and k = 2 (96 px), and the k = 2 log must
// be the k = 1 log with every length doubled (HD1: the same picture, only sharper). PNGs for review:
// docs/tasks/ME7/*.png (docs/tasks/TASK-ME7.md).

type Call = { op: string; args: unknown[] };

const recorder = (): { ctx: CanvasRenderingContext2D; calls: Call[] } => {
  const calls: Call[] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get(target, prop) {
      if (typeof prop !== "string") return undefined;
      if (prop in target) return target[prop];
      return (...args: unknown[]) => void calls.push({ op: prop, args });
    },
    set(target, prop, value) {
      target[prop as string] = value;
      calls.push({ op: `set:${String(prop)}`, args: [value] });
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
};

const record = (walls: PaintWall[], cell: number, look: WallLook, origin?: { x: number; y: number }): Call[] => {
  const r = recorder();
  paintWalls(r.ctx, walls, { cell, look, origin });
  return r.calls;
};

const round = (v: unknown): unknown =>
  typeof v === "number" ? Math.round(v * 1000) / 1000 : Array.isArray(v) ? v.map(round) : v;
const digest = (calls: Call[]): string =>
  createHash("sha256")
    .update(calls.map((c) => `${c.op}(${JSON.stringify(c.args.map(round))})`).join("\n"))
    .digest("hex")
    .slice(0, 16);

/** Arguments that are not lengths: angles (arc start and end), flags. */
const NOT_LENGTH: Record<string, ReadonlySet<number>> = { arc: new Set([3, 4, 5]) };
const LENGTH_PROPS = new Set(["set:lineWidth", "set:shadowBlur", "set:shadowOffsetX", "set:shadowOffsetY"]);

/** The call log with every length scaled by `f`. */
const scaled = (calls: Call[], f: number): Call[] =>
  calls.map(({ op, args }) => {
    if (op.startsWith("set:") && !LENGTH_PROPS.has(op)) return { op, args };
    const skip = NOT_LENGTH[op] ?? new Set<number>();
    const scale = (v: unknown, i: number): unknown =>
      skip.has(i) ? v : typeof v === "number" ? v * f : Array.isArray(v) ? v.map((x) => scale(x, -1)) : v;
    return { op, args: args.map(scale) };
  });

const close = (a: Call[], b: Call[]) => {
  expect(a.map((c) => c.op)).toEqual(b.map((c) => c.op));
  expect(a.map((c) => round(c.args))).toEqual(b.map((c) => round(c.args)));
};

// ---------------------------------------------------------------------------------------------------- the kinds

/** A bent run: east, then south-east (any angle). */
const BENT: number[][] = [[1, 2], [4, 2], [6, 4]];
const SHORT: number[][] = [[2, 3], [3, 3]];

const KINDS: Record<string, PaintWall[]> = {
  "wall": [{ kind: "wall", points: BENT }],
  "wall stone": [{ kind: "wall", points: BENT, style: "stone" }],
  "wall wood": [{ kind: "wall", points: BENT, style: "wood" }],
  "wall cave": [{ kind: "wall", points: BENT, style: "cave" }],
  "wall hedge": [{ kind: "wall", points: BENT, style: "hedge" }],
  "door closed": [{ kind: "door", points: SHORT }],
  "door open": [{ kind: "door", points: SHORT, open: true }],
  "window": [{ kind: "window", points: BENT }],
  "secret (GM)": [{ kind: "secret", points: BENT }],
  "secret revealed": [{ kind: "secret", points: SHORT, revealed: true }],
  "low wall": [{ kind: "low", points: BENT }],
  "one-way left": [{ kind: "oneway", points: BENT }],
  "one-way right": [{ kind: "oneway", points: BENT, side: "right" }],
};

/**
 * Call-log digests (see the header): [classic k = 1, classic k = 2, sprites k = 1, sprites k = 2]. A deliberate change
 * of the look changes them: check docs/tasks/ME7/*.png again and pin the new ones. A revealed, closed secret door is a
 * closed door, call for call.
 */
const SNAPSHOT: Record<string, [string, string, string, string]> = {
  "wall": ["4f8bfd0974cb7abd", "9a80e46b9748c583", "cb8d6bfd9614bde1", "b8691720da592192"],
  "wall stone": ["1ae729729e02e2b5", "fc6824d0703ecff4", "048652694cf8b1c2", "477550c325664812"],
  "wall wood": ["edd552f708fbaa7e", "061cf853864c000d", "b9800500d920ab38", "f0f3956ae3a1ee05"],
  "wall cave": ["1237b7639f4dcb39", "57929b529edde74d", "39cf2accb3c570be", "a2e3bad83f8be210"],
  "wall hedge": ["e57881b713754e47", "aeea5290ec479fd7", "209bb2db3b29bffd", "c5ace59ee1a0318b"],
  "door closed": ["fe39df820780eef6", "1dbd1a31a208d621", "4e954bcbfd986770", "1f6ffed0890c3c42"],
  "door open": ["91fcbb1da6e4fa85", "fccd9b32235301a6", "b31614ca0bea095b", "cb24678dbfe7d001"],
  "window": ["3c680700a84c875b", "0b5e94bc5fa05a52", "407fa0ccdd8d6119", "64fab8febbcc76c7"],
  "secret (GM)": ["ffe35909585d35d5", "a3400836f1225dc2", "d9944fab10f94ed7", "b4d73f3961e81513"],
  "secret revealed": ["fe39df820780eef6", "1dbd1a31a208d621", "4e954bcbfd986770", "1f6ffed0890c3c42"],
  "low wall": ["c9f1f36d15dfec47", "cdd1960dc1a3e7cd", "623de1d26841df27", "0bbaa52648ac8eb4"],
  "one-way left": ["7f0d52cd439e3289", "e52e116bb307227d", "e62014549dea892e", "a2db57e9bbc3df46"],
  "one-way right": ["6caba25edb3c8081", "2024da48a05f68b6", "ea0babc423f108eb", "78bc024a11511442"],
};

describe("walls painter: a snapshot of each kind in Classic and Sprites at k = 1 and k = 2", () => {
  for (const [name, walls] of Object.entries(KINDS)) {
    for (const look of ["classic", "sprites"] as const) {
      it(`${name}, ${look}: k = 2 is k = 1 with every length doubled`, () => {
        const k1 = record(walls, 48, look);
        const k2 = record(walls, 96, look);
        expect(k1.length).toBeGreaterThan(10);
        close(k2, scaled(k1, 2));
      });
    }
    it(`${name}: matches its pinned snapshot`, () => {
      const got = [record(walls, 48, "classic"), record(walls, 96, "classic"), record(walls, 48, "sprites"), record(walls, 96, "sprites")].map(digest);
      expect(got).toEqual(SNAPSHOT[name]);
    });
  }

  it("Classic and Sprites draw each kind differently", () => {
    for (const walls of Object.values(KINDS)) expect(digest(record(walls, 48, "classic"))).not.toBe(digest(record(walls, 48, "sprites")));
  });
});

// ---------------------------------------------------------------------------------------------------- what each kind shows

/** The paths stroked (or filled) while strokeStyle (or fillStyle) is `colour`. */
const strokesIn = (calls: Call[], colour: string): Call[][] => {
  const out: Call[][] = [];
  let stroke: unknown = null;
  let fill: unknown = null;
  let path: Call[] = [];
  for (const c of calls) {
    if (c.op === "set:strokeStyle") stroke = c.args[0];
    else if (c.op === "set:fillStyle") fill = c.args[0];
    else if (c.op === "beginPath") path = [];
    else if ((c.op === "stroke" && stroke === colour) || (c.op === "fill" && fill === colour)) out.push(path);
    else path.push(c);
  }
  return out;
};
const points = (path: Call[]) => path.filter((c) => c.op === "moveTo" || c.op === "lineTo").map((c) => c.args as [number, number]);

describe("walls painter: kinds", () => {
  it("a player's unrevealed secret door (sent as a wall) is drawn exactly as a wall", () => {
    const player: PaintWall = { kind: "wall", points: BENT, style: "stone" };
    expect(record([player], 48, "classic")).toEqual(record([{ kind: "wall", points: BENT, style: "stone" }], 48, "classic"));
  });

  it("the GM's secret door is dashed with a violet line; once revealed it is a door", () => {
    const secret = record([{ kind: "secret", points: BENT }], 48, "classic");
    expect(secret).toContainEqual({ op: "setLineDash", args: [[0.3 * 48, 0.14 * 48]] });
    expect(strokesIn(secret, "rgba(206,160,255,0.95)")).toHaveLength(1);
    const wall = record([{ kind: "wall", points: BENT }], 48, "classic");
    expect(wall.some((c) => c.op === "setLineDash" && (c.args[0] as number[]).length > 0)).toBe(false);
    for (const open of [false, true]) {
      expect(record([{ kind: "secret", points: SHORT, revealed: true, open }], 48, "sprites")).toEqual(record([{ kind: "door", points: SHORT, open }], 48, "sprites"));
    }
  });

  it("a closed door's leaf lies along the run; an open one is swung to the left as drawn, with its swing arc", () => {
    const leaf = (open: boolean) => {
      const calls = record([{ kind: "door", points: SHORT, open }], 48, "classic");
      return { calls, leaf: points(strokesIn(calls, "#8a5a2c")[0]!) };
    };
    const closed = leaf(false);
    // Drawn east from (2, 3) to (3, 3): the leaf spans x 96..144 at y 144.
    expect(Math.min(...closed.leaf.map((p) => p[0]))).toBeCloseTo(96);
    expect(Math.max(...closed.leaf.map((p) => p[0]))).toBeCloseTo(144);
    expect(closed.calls.some((c) => c.op === "arc" && c.args[2] === 48)).toBe(false);
    const open = leaf(true);
    // Swung about the hinge (2, 3) to the north (left of an eastward run): y 96..144 at x 96.
    expect(Math.min(...open.leaf.map((p) => p[1]))).toBeCloseTo(96);
    expect(Math.max(...open.leaf.map((p) => p[1]))).toBeCloseTo(144);
    expect(open.calls).toContainEqual({ op: "arc", args: [96, 144, 48, -Math.PI / 2, 0] });
  });

  it("a one-way wall's chevrons sit on its open side: left as drawn by default, right with side 'right'", () => {
    const run = (side?: "right") => record([{ kind: "oneway", points: [[1, 2], [4, 2]], ...(side ? { side } : {}) }], 48, "classic");
    const chevrons = (calls: Call[]) => strokesIn(calls, "#f0c060").flatMap(points);
    const left = chevrons(run());
    const right = chevrons(run("right"));
    expect(left.length).toBeGreaterThan(0);
    expect(left.every(([, y]) => y < 96)).toBe(true);
    expect(right.every(([, y]) => y > 96)).toBe(true);
  });

  it("a window shows glass and mullions; a low wall is narrower with capstones", () => {
    const window = record([{ kind: "window", points: BENT }], 48, "classic");
    expect(strokesIn(window, "rgba(170,212,236,0.92)")).toHaveLength(1);
    const widths = (calls: Call[]) => calls.filter((c) => c.op === "set:lineWidth").map((c) => c.args[0] as number);
    expect(Math.max(...widths(record([{ kind: "low", points: BENT }], 48, "classic")))).toBeLessThan(Math.max(...widths(record([{ kind: "wall", points: BENT }], 48, "classic"))));
  });

  it("each style draws in its own colours", () => {
    const fills = { stone: "#b0a99c", wood: "#8a5a2c", cave: "#5c5e62", hedge: "#3f6b2e" } as const;
    for (const [style, fill] of Object.entries(fills)) {
      expect(record([{ kind: "wall", points: BENT, style }], 48, "sprites")).toContainEqual({ op: "set:strokeStyle", args: [fill] });
    }
    // An unknown style is the default.
    expect(record([{ kind: "wall", points: BENT, style: "marble" }], 48, "classic")).toEqual(record([{ kind: "wall", points: BENT }], 48, "classic"));
  });

  it("skips unknown kinds and runs without two distinct points; leaves the context as it found it", () => {
    expect(record([{ kind: "portal", points: BENT }, { kind: "wall", points: [[1, 1], [1, 1]] }, { kind: "wall", points: [[Number.NaN, 0], [2, 2]] }], 48, "classic")).toEqual([]);
    const calls = record(Object.values(KINDS).flat(), 48, "sprites");
    expect(calls.filter((c) => c.op === "save").length).toBe(calls.filter((c) => c.op === "restore").length);
    expect(calls[0]!.op).toBe("save");
    expect(calls[calls.length - 1]!.op).toBe("restore");
  });

  it("an origin shifts the picture (an overlay cropped to the walls' squares)", () => {
    const walls: PaintWall[] = [{ kind: "wall", points: BENT, style: "stone" }];
    const at0 = record(walls, 48, "classic");
    const moved = record(walls, 48, "classic", { x: 1, y: 2 });
    const shift = (calls: Call[]) => calls.filter((c) => c.op === "moveTo" || c.op === "lineTo").map((c) => c.args as number[]);
    expect(round(shift(moved))).toEqual(round(shift(at0).map(([x, y]) => [x! - 48, y! - 96])));
  });

  it("cells of 48 px and below keep the fixed pixel sizes (phone, thumbnails)", () => {
    const widths = (cell: number) => record([{ kind: "door", points: SHORT }], cell, "classic").filter((c) => c.op === "set:lineWidth").map((c) => c.args[0]);
    expect(widths(16)).toEqual(widths(48));
  });
});

describe("wallBounds", () => {
  it("covers the points plus the margin, snapped out to whole squares", () => {
    expect(wallBounds([{ kind: "wall", points: BENT }])).toEqual({ x: 0, y: 1, w: 7, h: 4 });
    expect(WALL_MARGIN).toBe(0.5);
  });

  it("covers an open door's swung leaf and nothing for no drawable run", () => {
    expect(wallBounds([{ kind: "door", points: [[2, 3], [4, 3]] }])).toEqual({ x: 1, y: 2, w: 4, h: 2 });
    expect(wallBounds([{ kind: "door", points: [[2, 3], [4, 3]], open: true }])).toEqual({ x: -1, y: 0, w: 6, h: 6 });
    expect(wallBounds([])).toBeNull();
    expect(wallBounds([{ kind: "portal", points: BENT }])).toBeNull();
  });
});
