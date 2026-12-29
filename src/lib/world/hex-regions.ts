// The shape of a wilderness region on the hex crawl (Journey to Horizon, HF p.170): "The shape of the region can be
// whatever you want, as long as you don't encircle empty hexes." User answer 2026-10-30 (dcm-bxp.17, TASK-LN-N1 Q7):
// painting that leaves a region in more than one piece, or that encircles empty hexes, is refused.
// Pure module: bundled into Convex.
import { hexKey, neighbours, type Hex } from "./hex";

/** Most hexes of one region the shape checks read (a region rolls d12 hexes; the GM may paint more). */
export const MAX_REGION_HEXES = 400;

/** How many connected pieces the hexes form (neighbour to neighbour). No hexes: 0. */
export function pieces(hexes: readonly Hex[]): number {
  const left = new Map(hexes.map((h) => [hexKey(h), h]));
  let count = 0;
  while (left.size > 0) {
    count += 1;
    const [firstKey, first] = left.entries().next().value!;
    left.delete(firstKey);
    const queue = [first];
    while (queue.length > 0) {
      for (const n of neighbours(queue.pop()!)) {
        const key = hexKey(n);
        const found = left.get(key);
        if (found === undefined) continue;
        left.delete(key);
        queue.push(found);
      }
    }
  }
  return count;
}

/**
 * The hexes outside `region` that it encircles: those that can't reach the outside without crossing a hex of the
 * region. Searched from the rim of the region's bounding box grown by one hex, so the answer is every enclosed hex.
 */
export function enclosedHexes(region: readonly Hex[]): Hex[] {
  if (region.length < 6) return []; // six hexes are the smallest ring
  const inRegion = new Set(region.map(hexKey));
  const qs = region.map((h) => h.q);
  const rs = region.map((h) => h.r);
  const box = { q0: Math.min(...qs) - 1, q1: Math.max(...qs) + 1, r0: Math.min(...rs) - 1, r1: Math.max(...rs) + 1 };
  const inBox = (h: Hex) => h.q >= box.q0 && h.q <= box.q1 && h.r >= box.r0 && h.r <= box.r1;
  const reached = new Set<string>();
  const queue: Hex[] = [];
  const visit = (h: Hex) => {
    const key = hexKey(h);
    if (!inBox(h) || inRegion.has(key) || reached.has(key)) return;
    reached.add(key);
    queue.push(h);
  };
  for (let q = box.q0; q <= box.q1; q++) for (const r of [box.r0, box.r1]) visit({ q, r });
  for (let r = box.r0; r <= box.r1; r++) for (const q of [box.q0, box.q1]) visit({ q, r });
  while (queue.length > 0) for (const n of neighbours(queue.pop()!)) visit(n);
  const out: Hex[] = [];
  for (let q = box.q0 + 1; q < box.q1; q++) {
    for (let r = box.r0 + 1; r < box.r1; r++) {
      const key = hexKey({ q, r });
      if (!inRegion.has(key) && !reached.has(key)) out.push({ q, r });
    }
  }
  return out;
}

/**
 * Why painting `hex` with a region is refused, or null. `members`: the region's other hexes (without `hex`).
 * `isEmpty(h)`: the hex belongs to no region. A region's first hex goes anywhere; the next ones touch it.
 */
export function paintProblem(hex: Hex, members: readonly Hex[], isEmpty: (h: Hex) => boolean): string | null {
  if (members.length > 0 && !members.some((m) => neighbours(m).some((n) => n.q === hex.q && n.r === hex.r))) {
    return "Paint a hex next to the region: a region is one piece (HF p.170).";
  }
  const before = new Set(enclosedHexes(members).map(hexKey));
  const closed = enclosedHexes([...members, hex]).filter((h) => !before.has(hexKey(h)) && isEmpty(h));
  return closed.length > 0 ? `That would encircle ${closed.length === 1 ? "an empty hex" : `${closed.length} empty hexes`} (HF p.170).` : null;
}

/**
 * Why taking `hex` out of its region (cleared, or painted with another one) is refused, or null. `members`: the
 * region's other hexes. `leavesEmpty`: the hex ends with no region. A region already in pieces may still shrink.
 */
export function unpaintProblem(hex: Hex, members: readonly Hex[], leavesEmpty: boolean): string | null {
  if (pieces(members) > pieces([...members, hex])) return "That would split the region in two (HF p.170).";
  if (leavesEmpty && enclosedHexes(members).some((h) => h.q === hex.q && h.r === hex.r)) return "That would leave an empty hex encircled by the region (HF p.170).";
  return null;
}
