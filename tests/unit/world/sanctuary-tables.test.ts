import { describe, expect, it } from "vitest";

import {
  CRISES,
  DRIVES,
  joinName,
  nameElements,
  POLITICAL_SYSTEMS,
  POPULATIONS,
  QUIRKS,
  rollSanctuary,
  rollSettlementName,
  sanctuaryLines,
  SETTLEMENT_NAME_ROWS,
  SIZES,
  TRADE_EXPORTS,
} from "@/lib/world/sanctuary-tables";

function dice(...values: number[]) {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error("out of dice");
    return values[i++]!;
  };
}

describe("sanctuary dice tables (HF p.174; dcm-bxp.17 Q8)", () => {
  it("has one entry per die face", () => {
    expect([TRADE_EXPORTS, QUIRKS, CRISES, DRIVES, POLITICAL_SYSTEMS, SIZES, POPULATIONS].map((t) => t.length)).toEqual([20, 12, 10, 10, 8, 6, 4]);
    for (const t of [TRADE_EXPORTS, QUIRKS, CRISES, DRIVES, POLITICAL_SYSTEMS, SIZES, POPULATIONS]) expect(new Set(t).size).toBe(t.length);
  });

  it("the book's example: 9, 2, 1, 1, 5, 5, 1", () => {
    const roll = rollSanctuary(dice(9, 2, 1, 1, 5, 5, 1));
    expect(roll).toEqual({ trade: 9, quirk: 2, crisis: 1, drive: 1, political: [5], size: 5, population: 1 });
    expect(sanctuaryLines(roll)).toEqual([
      "Trade & Exports (d20 9): Crafting specialty food or drink",
      "Quirk (d12 2): Elaborate murals or public art forms",
      "Crisis (d10 1): Crime or banditry",
      "Drive (d10 1): Recognition or redemption",
      "Political System (d8 5): Merchant guild",
      "Size (d6 5): Large town",
      "Population (d4 1): Sparse",
    ]);
  });

  it("a Political System 8 rolls two systems, never another 8", () => {
    const roll = rollSanctuary(dice(1, 1, 1, 1, 8, 8, 3, 7, 6, 4));
    expect(roll.political).toEqual([3, 7]);
    expect(sanctuaryLines(roll)[4]).toBe("Political System (d8 8: 3 and 7): Religious order and Elected officials");
    expect(roll.size).toBe(6);
    expect(roll.population).toBe(4);
  });
});

describe("settlement names (HF p.175; dcm-bxp.17 Q8)", () => {
  it("has 100 rows, each with at least one element", () => {
    expect(SETTLEMENT_NAME_ROWS).toHaveLength(100);
    for (const row of SETTLEMENT_NAME_ROWS) expect(nameElements(row).every((e) => /^[A-Z][a-z]+$/.test(e))).toBe(true);
  });

  it("writes out optional parts", () => {
    expect(nameElements("Ash, Axe(l)")).toEqual(["Ash", "Axe", "Axel"]);
    expect(nameElements("H(e)aven")).toEqual(["Haven", "Heaven"]);
    expect(nameElements("Wes(t), E(a)st, Nor(th), South")).toEqual(["Wes", "West", "Est", "East", "Nor", "North", "South"]);
  });

  it("the book's first example: 44 and 03 can make Axehead", () => {
    // d100 44, d100 3, then the 1st element of row 44 (Head) and the 2nd of row 03 (Axe).
    const roll = rollSettlementName(dice(44, 3, 1, 2));
    expect(roll.rolls).toEqual([44, 3]);
    expect(roll.elements).toEqual([
      ["Head", "Heath"],
      ["Ash", "Axe", "Axel"],
    ]);
    expect(roll.names).toEqual(["Headaxe", "Axehead"]);
    expect(joinName("Cliff", "Mount")).toBe("Cliffmount");
  });

  it("00 is the last row", () => {
    expect(rollSettlementName(dice(100, 1, 1, 1)).elements[0]).toEqual(["Yard", "Yarn", "Yor"]);
  });
});
