// Journey to Horizon: the dice tables for creating sanctuaries (HF p.174) and the Settlement Name table (HF p.175).
// User answer 2026-10-30 (dcm-bxp.17, TASK-LN-N1 Q8): build both generators. The entries are the tables' short
// labels; index 0 is the die's 1. Pure module: bundled into Convex.

type Roll = (sides: number) => number;

/** "TRADE & EXPORTS (d20)" */
export const TRADE_EXPORTS: readonly string[] = [
  "Farming",
  "Herding, husbandry, or taming",
  "Fishing, hunting, or trapping",
  "Mining",
  "Lumber or woodworking",
  "Shipbuilding or sailing",
  "Weaving, dyeing, or textiles",
  "Smithing or jewelrymaking",
  "Crafting specialty food or drink",
  "Luxuries",
  "Mechanical craft",
  "Engineering",
  "Entertainment or the arts",
  "Specialty craft",
  "Scholarship and knowledge",
  "Religious service or instruction",
  "Banking or finance",
  "Merchant trade",
  "Smuggling or illicit trade",
  "Military",
];

/** "QUIRK (d12)" */
export const QUIRKS: readonly string[] = [
  "Colors and patterns with special meaning",
  "Elaborate murals or public art forms",
  "Strong oral tradition (e.g., myths, poetry)",
  "Clockwork precision and scheduling",
  "Belief in household spirits, sacred animals, or special charms and talismans",
  "Harmless cultural taboo (for example, never use a person’s given name)",
  "Elaborate festivals with special masks or costumes",
  "Inverted hierarchy where children make community decisions",
  "Strange death and burial customs",
  "Strict hygiene and cleanliness rules",
  "Dialect unintelligible to outsiders",
  "Body mods such as piercings or tattoos",
];

/** "CRISIS (d10)" */
export const CRISES: readonly string[] = [
  "Crime or banditry",
  "Famine or drought",
  "Disease or plague",
  "Flood or fire",
  "Political strife",
  "Religious schism",
  "Wild beasts or monsters",
  "Curse or other magical disaster",
  "Scarcity of a resource vital to key industry or trade",
  "Hostile neighbors",
];

/** "DRIVE (d10)" */
export const DRIVES: readonly string[] = [
  "Recognition or redemption",
  "Holiness or religious purity",
  "Preserving tradition",
  "Security or protection",
  "Scientific or magical achievement",
  "Vendetta or rivalry",
  "Prosperity or abundance",
  "War or conquest",
  "Survival or expansion",
  "Knowledge or discovery",
];

/** "POLITICAL SYSTEM (d8)"; 8 is "Multiple (roll twice and combine)". */
export const POLITICAL_SYSTEMS: readonly string[] = [
  "Inherited leadership",
  "Council of elders",
  "Religious order",
  "Military leader",
  "Merchant guild",
  "Family or clan assembly",
  "Elected officials",
  "Multiple (roll twice and combine)",
];

/** "SIZE (d6)" */
export const SIZES: readonly string[] = [
  "Isolated dwelling",
  "Hamlet",
  "Village",
  "Small town",
  "Large town",
  "City",
];

/** "POPULATION (d4)" */
export const POPULATIONS: readonly string[] = [
  "Sparse",
  "Stable",
  "Full",
  "Crowded",
];

/** The Political System entry that rolls twice. */
export const MULTIPLE_SYSTEMS = 8;

export type SanctuaryRoll = {
  trade: number;
  quirk: number;
  crisis: number;
  drive: number;
  /** One system, or two when the d8 came up 8 (neither of them 8). */
  political: number[];
  size: number;
  population: number;
};

/**
 * HF p.174: "You can also generate sanctuaries by rolling a d20, a d12, two d10s, a d8, a d6, and a d4, then comparing
 * the results to the tables below." The dice are rolled in that order (the d10s: Crisis, then Drive). A Political
 * System 8 rolls the d8 twice more; a further 8 is rolled again, as the user answered for the Encounter table's 2
 * (2026-10-30: "no chains"): the book does not say, so this follows that answer.
 */
export function rollSanctuary(roll: Roll): SanctuaryRoll {
  const trade = roll(20);
  const quirk = roll(12);
  const crisis = roll(10);
  const drive = roll(10);
  const first = roll(8);
  const again = () => {
    for (;;) {
      const next = roll(8);
      if (next !== MULTIPLE_SYSTEMS) return next;
    }
  };
  const political = first === MULTIPLE_SYSTEMS ? [again(), again()] : [first];
  return { trade, quirk, crisis, drive, political, size: roll(6), population: roll(4) };
}

/** The rolled sanctuary as lines for the marker's notes: each table's name, the die's result and the entry. */
export function sanctuaryLines(r: SanctuaryRoll): string[] {
  const systems = r.political.map((p) => POLITICAL_SYSTEMS[p - 1]).join(" and ");
  return [
    `Trade & Exports (d20 ${r.trade}): ${TRADE_EXPORTS[r.trade - 1]}`,
    `Quirk (d12 ${r.quirk}): ${QUIRKS[r.quirk - 1]}`,
    `Crisis (d10 ${r.crisis}): ${CRISES[r.crisis - 1]}`,
    `Drive (d10 ${r.drive}): ${DRIVES[r.drive - 1]}`,
    `Political System (d8 ${r.political.length > 1 ? `${MULTIPLE_SYSTEMS}: ${r.political.join(" and ")}` : r.political[0]}): ${systems}`,
    `Size (d6 ${r.size}): ${SIZES[r.size - 1]}`,
    `Population (d4 ${r.population}): ${POPULATIONS[r.population - 1]}`,
  ];
}

/** The header of a rolled sanctuary in a marker's notes. */
export const SANCTUARY_NOTES_HEADER = "Sanctuary roll (HF p.174)";

/**
 * "SETTLEMENT NAME (d100 × 2)", as printed: row 1 is roll 01, the last row is roll 00. A bracketed part is optional
 * ("Axe(l)" is Axe or Axel).
 */
export const SETTLEMENT_NAME_ROWS: readonly string[] = [
  "Ale, All", "Arth, Earth", "Ash, Axe(l)", "Bane, Blain", "Barrow, Berry, Bear",
  "Beach, Beck, Black", "Bog, Ball", "Bridge, Brook", "Burn, Burl", "Bury, Borough",
  "Bush, Bun", "Care, Craft", "Cath, Cot, Cawd", "Church, Churn", "Circle, Curry",
  "Clair, Clear", "Cleft, Cliff", "Cor(e), Curse", "Crag, Craig, Krieg", "Croft, Cross",
  "Crow(n), Castle", "Dale, Down", "Dark, Dun, Dan", "Deep, Dire", "Ditch, Dyn",
  "Eld, Elder", "Fall, Fell", "Farm, Free", "Fen, Fin, Firth", "Ferry, Field",
  "Fold, Ford", "Foot, Fort", "Gard(en), Garth", "Gast, Ghost", "Gate, Gain",
  "Glass, Glist", "Glen, Glow", "Gold, Silver", "Gower, Gorm", "Gray, Grove",
  "Gully, Gil(l)", "Ham, Hay", "H(e)aven", "Head, Heath", "High, Hait",
  "Hill, Hell", "Hollow, Hold", "Holm, Home", "Holy, Hope", "Hurst, Harm",
  "Ill, Isle", "Ire, Iron", "Kirk", "Knock", "Law(n), Lane",
  "Lee, Leigh", "Lone, Low", "Long, Lost", "Mark, Market", "Marsh",
  "Mead(ow)", "Mill, Mail", "Mint, Mist, Mast", "Mon(t), Mount", "Moor, Moss",
  "Oak, Ole", "Pale, Pill", "Pen(na), Peel", "Pike, Pest", "Plain, Plough",
  "Port(er)", "Quarter, Quay", "Quill, Quip", "Rath, Rasp", "Raven, Rook",
  "Red, Rell", "Rick, Rock", "Ridge, Ritter", "River, Ren", "Road, Roan",
  "Roe, Row", "Shade, Shay", "Shire, Shore", "Silk, Sill", "Small, Shaw",
  "Stoke, Stoat", "Straight, Strath", "Stream, Strain", "Strong, Stone", "Thorn(e), Thorp, Thane",
  "Tree, Trace", "Up, Over", "Vale, Valley, Vain", "Water, Waste, Wander", "Well, Will",
  "Wes(t), E(a)st, Nor(th), South", "Whisper, Wood", "White, With", "Wood, Wend", "Yard, Yarn, Yor",
];

/** A printed row's elements, with each optional part written out: "Ash, Axe(l)" gives Ash, Axe, Axel. */
export function nameElements(row: string): string[] {
  return row.split(",").flatMap((raw) => {
    const part = raw.trim();
    const open = part.indexOf("(");
    const close = part.indexOf(")");
    if (open < 0 || close < open) return [part];
    return [part.slice(0, open) + part.slice(close + 1), part.slice(0, open) + part.slice(open + 1, close) + part.slice(close + 1)];
  });
}

/** Two elements as one name: the second in lower case after the first ("Axe" + "Head" is "Axehead"). */
export const joinName = (first: string, second: string) => `${first}${second.toLowerCase()}`;

export type SettlementNameRoll = {
  /** The two d100 results, 1 to 100 (100 is the printed 00). */
  rolls: [number, number];
  /** Each result's elements. */
  elements: [string[], string[]];
  /** One element of each result, picked by a die, in either order (the book's examples use both). */
  names: [string, string];
};

/**
 * HF p.175: "To generate a name for a settlement, sanctuary, or other location, roll a d100 twice and combine one
 * element from each result." One element of each row is picked by a die; the GM may combine the others by hand.
 */
export function rollSettlementName(roll: Roll): SettlementNameRoll {
  const rolls: [number, number] = [roll(100), roll(100)];
  const elements: [string[], string[]] = [nameElements(SETTLEMENT_NAME_ROWS[rolls[0] - 1]!), nameElements(SETTLEMENT_NAME_ROWS[rolls[1] - 1]!)];
  const a = elements[0][roll(elements[0].length) - 1]!;
  const b = elements[1][roll(elements[1].length) - 1]!;
  return { rolls, elements, names: [joinName(a, b), joinName(b, a)] };
}
