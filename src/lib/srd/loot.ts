// GENERATED FILE, do not edit by hand. Generator: scripts/srd/gen-loot.mjs (plan .omc/plans/homebrew.yaml, LT1).
// Rerun: node scripts/srd/gen-loot.mjs --core <core.txt> --hf <hopefear.txt>, with the two books' text extracted
// locally from .reference-private/ (never committed). The loot (item) and consumable tables of the Core Rulebook
// (pp.129-133) and Hope & Fear (pp.54-59), verbatim. Pure data: imports only ./loot-types; import this leaf module
// directly, never through the srd barrel.

import type { LootDef } from "./loot-types";

/** Every SRD loot item and consumable, in book order: Core items, Core consumables, H&F items, H&F consumables. */
export const LOOT: readonly LootDef[] = [
  {
    id: "premium-bedroll",
    name: "Premium Bedroll",
    kind: "item",
    roll: 1,
    rarities: ["common"],
    text: "During downtime, you automatically clear a Stress.",
    source: "core",
    page: 129
  },
  {
    id: "piper-whistle",
    name: "Piper Whistle",
    kind: "item",
    roll: 2,
    rarities: ["common", "uncommon"],
    text: "This handcrafted whistle has a distinctive sound. When you blow this whistle, its piercing tone can be heard within a 1-mile radius.",
    source: "core",
    page: 129
  },
  {
    id: "charging-quiver",
    name: "Charging Quiver",
    kind: "item",
    roll: 3,
    rarities: ["common", "uncommon", "rare"],
    text: "When you succeed on an attack with an arrow stored in this quiver, gain a bonus to the damage roll equal to your current tier.",
    source: "core",
    page: 129
  },
  {
    id: "alistairs-torch",
    name: "Alistair’s Torch",
    kind: "item",
    roll: 4,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can light this magic torch at will. The flame’s light fills a much larger space than it should, enough to illuminate a cave bright as day.",
    source: "core",
    page: 129
  },
  {
    id: "speaking-orbs",
    name: "Speaking Orbs",
    kind: "item",
    roll: 5,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This pair of orbs allows any creatures holding them to communicate with each other across any distance.",
    source: "core",
    page: 129
  },
  {
    id: "manacles",
    name: "Manacles",
    kind: "item",
    roll: 6,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This pair of locking cuffs comes with a key.",
    source: "core",
    page: 129
  },
  {
    id: "arcane-cloak",
    name: "Arcane Cloak",
    kind: "item",
    roll: 7,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "A creature with a Spellcast trait wearing this cloak can adjust its color, texture, and size at will.",
    source: "core",
    page: 129
  },
  {
    id: "woven-net",
    name: "Woven Net",
    kind: "item",
    roll: 8,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can make a Finesse Roll using this net to trap a small creature. A trapped target can break free with a successful Attack Roll (16).",
    source: "core",
    page: 129
  },
  {
    id: "fire-jar",
    name: "Fire Jar",
    kind: "item",
    roll: 9,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can pour out the strange liquid contents of this jar to instantly produce fire. The contents regenerate when you take a long rest.",
    source: "core",
    page: 129
  },
  {
    id: "suspended-rod",
    name: "Suspended Rod",
    kind: "item",
    roll: 10,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This flat rod is inscribed with runes. When you activate the rod, it is immediately suspended in place. Until the rod is deactivated, it can’t move, doesn’t abide by the rules of gravity, and remains in place.",
    source: "core",
    page: 129
  },
  {
    id: "glamour-stone",
    name: "Glamour Stone",
    kind: "item",
    roll: 11,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Activate this pebble-sized stone to memorize the appearance of someone you can see. Spend a Hope to magically recreate this guise on yourself as an illusion.",
    source: "core",
    page: 129
  },
  {
    id: "empty-chest",
    name: "Empty Chest",
    kind: "item",
    roll: 12,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This magical chest appears empty. When you speak a specific trigger word or action and open the chest, you can see the items stored within it.",
    source: "core",
    page: 129
  },
  {
    id: "companion-case",
    name: "Companion Case",
    kind: "item",
    roll: 13,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This case can fit a small animal companion. While the companion is inside, the animal and case are immune to all damage and harmful effects.",
    source: "core",
    page: 129
  },
  {
    id: "piercing-arrows",
    name: "Piercing Arrows",
    kind: "item",
    roll: 14,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Three times per rest when you succeed on an attack with one of these arrows, you can add your Proficiency to the damage roll.",
    source: "core",
    page: 129
  },
  {
    id: "valorstone",
    name: "Valorstone",
    kind: "item",
    roll: 15,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can attach this stone to armor that doesn’t already have a feature. The armor gains the following feature. Resilient: Before you mark your last Armor Slot, roll a d6. On a result of 6, reduce the severity by one threshold without marking an Armor Slot.",
    source: "core",
    page: 129
  },
  {
    id: "skeleton-key",
    name: "Skeleton Key",
    kind: "item",
    roll: 16,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "When you use this key to open a locked door, you gain advantage on the Finesse Roll.",
    source: "core",
    page: 129
  },
  {
    id: "arcane-prism",
    name: "Arcane Prism",
    kind: "item",
    roll: 17,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Position this prism in a location of your choosing and activate it. All allies within Close range of it gain a +1 bonus to their Spellcast Rolls. While activated, the prism can’t be moved. Once the prism is deactivated, it can’t be activated again until your next long rest.",
    source: "core",
    page: 129
  },
  {
    id: "minor-stamina-potion-recipe",
    name: "Minor Stamina Potion Recipe",
    kind: "item",
    roll: 18,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "As a downtime move, you can use the bone of a creature to craft a Minor Stamina Potion.",
    source: "core",
    page: 129
  },
  {
    id: "minor-health-potion-recipe",
    name: "Minor Health Potion Recipe",
    kind: "item",
    roll: 19,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "As a downtime move, you can use a vial of blood to craft a Minor Health Potion.",
    source: "core",
    page: 129
  },
  {
    id: "homing-compasses",
    name: "Homing Compasses",
    kind: "item",
    roll: 20,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "These two compasses point toward each other no matter how far apart they are.",
    source: "core",
    page: 130
  },
  {
    id: "corrector-sprite",
    name: "Corrector Sprite",
    kind: "item",
    roll: 21,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This tiny sprite sits in the curve of your ear canal and whispers helpful advice during combat. Once per short rest, you can gain advantage on an attack roll.",
    source: "core",
    page: 130
  },
  {
    id: "gecko-gloves",
    name: "Gecko Gloves",
    kind: "item",
    roll: 22,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can climb up vertical surfaces and across ceilings.",
    source: "core",
    page: 130
  },
  {
    id: "lorekeeper",
    name: "Lorekeeper",
    kind: "item",
    roll: 23,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can store the name and details of up to three hostile creatures inside this book. You gain a +1 bonus to action rolls against those creatures.",
    source: "core",
    page: 130
  },
  {
    id: "vial-of-darksmoke-recipe",
    name: "Vial of Darksmoke Recipe",
    kind: "item",
    roll: 24,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "As a downtime move, you can mark a Stress to craft a Vial of Darksmoke.",
    source: "core",
    page: 130
  },
  {
    id: "bloodstone",
    name: "Bloodstone",
    kind: "item",
    roll: 25,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can attach this stone to a weapon that doesn’t already have a feature. The weapon gains the following feature. Brutal: When you roll the maximum value on a damage die, roll an additional damage die.",
    source: "core",
    page: 130
  },
  {
    id: "greatstone",
    name: "Greatstone",
    kind: "item",
    roll: 26,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can attach this stone to a weapon that doesn’t already have a feature. The weapon gains the following feature. Powerful: On a successful attack, roll an additional damage die and discard the lowest result.",
    source: "core",
    page: 130
  },
  {
    id: "glider",
    name: "Glider",
    kind: "item",
    roll: 27,
    rarities: ["uncommon", "rare", "legendary"],
    text: "While falling, you can mark a Stress to deploy this small parachute and glide safely to the ground.",
    source: "core",
    page: 130
  },
  {
    id: "ring-of-silence",
    name: "Ring of Silence",
    kind: "item",
    roll: 28,
    rarities: ["uncommon", "rare", "legendary"],
    text: "Spend a Hope to activate this ring. Your footsteps are silent until your next rest.",
    source: "core",
    page: 130
  },
  {
    id: "calming-pendant",
    name: "Calming Pendant",
    kind: "item",
    roll: 29,
    rarities: ["uncommon", "rare", "legendary"],
    text: "When you would mark your last Stress, roll a d6. On a result of 5 or higher, don’t mark it.",
    source: "core",
    page: 130
  },
  {
    id: "dual-flask",
    name: "Dual Flask",
    kind: "item",
    roll: 30,
    rarities: ["uncommon", "rare", "legendary"],
    text: "This flask can hold two different liquids. You can swap between them by flipping a small switch on the flask’s side.",
    source: "core",
    page: 130
  },
  {
    id: "bag-of-ficklesand",
    name: "Bag of Ficklesand",
    kind: "item",
    roll: 31,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can convince this small bag of sand to be much heavier or lighter with a successful Presence Roll (10). Additionally, on a successful Finesse Roll (10), you can blow a bit of sand into a target’s face to make them temporarily Vulnerable.",
    source: "core",
    page: 130
  },
  {
    id: "ring-of-resistance",
    name: "Ring of Resistance",
    kind: "item",
    roll: 32,
    rarities: ["uncommon", "rare", "legendary"],
    text: "Once per long rest, you can activate this ring after a successful attack against you to halve the damage.",
    source: "core",
    page: 130
  },
  {
    id: "phoenix-feather",
    name: "Phoenix Feather",
    kind: "item",
    roll: 33,
    rarities: ["uncommon", "rare", "legendary"],
    text: "If you have at least one Phoenix Feather on you when you fall unconscious, you gain a +1 bonus to the roll you make to determine whether you gain a scar.",
    source: "core",
    page: 130
  },
  {
    id: "box-of-many-goods",
    name: "Box of Many Goods",
    kind: "item",
    roll: 34,
    rarities: ["uncommon", "rare", "legendary"],
    text: "Once per long rest, you can open this small box and roll a d12. On a result of 1–6, it’s empty. On a result of 7–10, it contains one random common consumable. On a result of 11–12, it contains two random common consumables.",
    source: "core",
    page: 130
  },
  {
    id: "airblade-charm",
    name: "Airblade Charm",
    kind: "item",
    roll: 35,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can attach this charm to a weapon with a Melee range. Three times per rest, you can activate the charm and attack a target within Close range.",
    source: "core",
    page: 130
  },
  {
    id: "portal-seed",
    name: "Portal Seed",
    kind: "item",
    roll: 36,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can plant this seed in the ground to grow a portal in that spot. The portal is ready to use in 24 hours. You can use this portal to travel to any other location where you planted a portal seed. A portal can be destroyed by dealing any amount of magic damage to it.",
    source: "core",
    page: 130
  },
  {
    id: "paragons-chain",
    name: "Paragon’s Chain",
    kind: "item",
    roll: 37,
    rarities: ["rare", "legendary"],
    text: "As a downtime move, you can meditate on an ideal or principle you hold dear and focus your will into this chain. Once per long rest, you can spend a Hope to roll a d20 as your Hope Die for rolls that directly align with that principle.",
    source: "core",
    page: 130
  },
  {
    id: "elusive-amulet",
    name: "Elusive Amulet",
    kind: "item",
    roll: 38,
    rarities: ["rare", "legendary"],
    text: "Once per long rest, you can activate this amulet to become Hidden until you move. While Hidden in this way, you remain unseen even if an adversary moves to where they would normally see you.",
    source: "core",
    page: 130
  },
  {
    id: "hopekeeper-locket",
    name: "Hopekeeper Locket",
    kind: "item",
    roll: 39,
    rarities: ["rare", "legendary"],
    text: "During a long rest, if you have 6 Hope, you can spend a Hope to imbue this locket with your bountiful resolve. When you have 0 Hope, you can use the locket to immediately gain a Hope. The locket must be re-imbued before it can be used this way again.",
    source: "core",
    page: 130
  },
  {
    id: "infinite-bag",
    name: "Infinite Bag",
    kind: "item",
    roll: 40,
    rarities: ["rare", "legendary"],
    text: "When you store items in this bag, they are kept in a pocket dimension that never runs out of space. You can retrieve an item at any time.",
    source: "core",
    page: 130
  },
  {
    id: "stride-relic",
    name: "Stride Relic",
    kind: "item",
    roll: 41,
    rarities: ["rare", "legendary"],
    text: "You gain a +1 bonus to your Agility. You can only carry one relic.",
    source: "core",
    page: 130
  },
  {
    id: "bolster-relic",
    name: "Bolster Relic",
    kind: "item",
    roll: 42,
    rarities: ["rare", "legendary"],
    text: "You gain a +1 bonus to your Strength. You can only carry one relic.",
    source: "core",
    page: 130
  },
  {
    id: "control-relic",
    name: "Control Relic",
    kind: "item",
    roll: 43,
    rarities: ["rare", "legendary"],
    text: "You gain a +1 bonus to your Finesse. You can only carry one relic.",
    source: "core",
    page: 130
  },
  {
    id: "attune-relic",
    name: "Attune Relic",
    kind: "item",
    roll: 44,
    rarities: ["rare", "legendary"],
    text: "You gain a +1 bonus to your Instinct. You can only carry one relic.",
    source: "core",
    page: 130
  },
  {
    id: "charm-relic",
    name: "Charm Relic",
    kind: "item",
    roll: 45,
    rarities: ["rare", "legendary"],
    text: "You gain a +1 bonus to your Presence. You can only carry one relic.",
    source: "core",
    page: 130
  },
  {
    id: "enlighten-relic",
    name: "Enlighten Relic",
    kind: "item",
    roll: 46,
    rarities: ["rare", "legendary"],
    text: "You gain a +1 bonus to your Knowledge. You can only carry one relic.",
    source: "core",
    page: 130
  },
  {
    id: "honing-relic",
    name: "Honing Relic",
    kind: "item",
    roll: 47,
    rarities: ["rare", "legendary"],
    text: "You gain a +1 bonus to an Experience of your choice. You can only carry one relic.",
    source: "core",
    page: 130
  },
  {
    id: "flickerfly-pendant",
    name: "Flickerfly Pendant",
    kind: "item",
    roll: 48,
    rarities: ["rare", "legendary"],
    text: "While you carry this pendant, your weapons with a Melee range that deal physical damage have a gossamer sheen and can attack targets within Very Close range.",
    source: "core",
    page: 130
  },
  {
    id: "lakestrider-boots",
    name: "Lakestrider Boots",
    kind: "item",
    roll: 49,
    rarities: ["legendary"],
    text: "You can walk on the surface of water as if it were soft ground.",
    source: "core",
    page: 130
  },
  {
    id: "clay-companion",
    name: "Clay Companion",
    kind: "item",
    roll: 50,
    rarities: ["legendary"],
    text: "When you sculpt this ball of clay into a clay animal companion, it behaves as that animal. For example, a clay spider can spin clay webs, while a clay bird can fly. The clay companion retains memory and identity across different shapes, but they can adopt new mannerisms with each form.",
    source: "core",
    page: 131
  },
  {
    id: "mythic-dust-recipe",
    name: "Mythic Dust Recipe",
    kind: "item",
    roll: 51,
    rarities: ["legendary"],
    text: "As a downtime move, you can use a handful of fine gold dust to craft Mythic Dust.",
    source: "core",
    page: 131
  },
  {
    id: "shard-of-memory",
    name: "Shard of Memory",
    kind: "item",
    roll: 52,
    rarities: ["legendary"],
    text: "Once per long rest, you can spend 2 Hope to recall a domain card from your vault instead of paying its Recall Cost.",
    source: "core",
    page: 131
  },
  {
    id: "gem-of-alacrity",
    name: "Gem of Alacrity",
    kind: "item",
    roll: 53,
    rarities: ["legendary"],
    text: "You can attach this gem to a weapon, allowing you to use your Agility when making an attack with that weapon.",
    source: "core",
    page: 131
  },
  {
    id: "gem-of-might",
    name: "Gem of Might",
    kind: "item",
    roll: 54,
    rarities: ["legendary"],
    text: "You can attach this gem to a weapon, allowing you to use your Strength when making an attack with that weapon.",
    source: "core",
    page: 131
  },
  {
    id: "gem-of-precision",
    name: "Gem of Precision",
    kind: "item",
    roll: 55,
    rarities: ["legendary"],
    text: "You can attach this gem to a weapon, allowing you to use your Finesse when making an attack with that weapon.",
    source: "core",
    page: 131
  },
  {
    id: "gem-of-insight",
    name: "Gem of Insight",
    kind: "item",
    roll: 56,
    rarities: ["legendary"],
    text: "You can attach this gem to a weapon, allowing you to use your Instinct when making an attack with that weapon.",
    source: "core",
    page: 131
  },
  {
    id: "gem-of-audacity",
    name: "Gem of Audacity",
    kind: "item",
    roll: 57,
    rarities: ["legendary"],
    text: "You can attach this gem to a weapon, allowing you to use your Presence when making an attack with that weapon.",
    source: "core",
    page: 131
  },
  {
    id: "gem-of-sagacity",
    name: "Gem of Sagacity",
    kind: "item",
    roll: 58,
    rarities: ["legendary"],
    text: "You can attach this gem to a weapon, allowing you to use your Knowledge when making an attack with that weapon.",
    source: "core",
    page: 131
  },
  {
    id: "ring-of-unbreakable-resolve",
    name: "Ring of Unbreakable Resolve",
    kind: "item",
    roll: 59,
    rarities: ["legendary"],
    text: "Once per session, when the GM spends a Fear, you can spend 4 Hope to cancel the effects of that spent Fear.",
    source: "core",
    page: 131
  },
  {
    id: "belt-of-unity",
    name: "Belt of Unity",
    kind: "item",
    roll: 60,
    rarities: ["legendary"],
    text: "Once per session, you can spend 5 Hope to lead a Tag Team Roll with three PCs instead of two.",
    source: "core",
    page: 131
  },
  {
    id: "stride-potion",
    name: "Stride Potion",
    kind: "consumable",
    roll: 1,
    rarities: ["common"],
    text: "You gain a +1 bonus to your next Agility Roll.",
    source: "core",
    page: 132
  },
  {
    id: "bolster-potion",
    name: "Bolster Potion",
    kind: "consumable",
    roll: 2,
    rarities: ["common", "uncommon"],
    text: "You gain a +1 bonus to your next Strength Roll.",
    source: "core",
    page: 132
  },
  {
    id: "control-potion",
    name: "Control Potion",
    kind: "consumable",
    roll: 3,
    rarities: ["common", "uncommon", "rare"],
    text: "You gain a +1 bonus to your next Finesse Roll.",
    source: "core",
    page: 132
  },
  {
    id: "attune-potion",
    name: "Attune Potion",
    kind: "consumable",
    roll: 4,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your next Instinct Roll.",
    source: "core",
    page: 132
  },
  {
    id: "charm-potion",
    name: "Charm Potion",
    kind: "consumable",
    roll: 5,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your next Presence Roll.",
    source: "core",
    page: 132
  },
  {
    id: "enlighten-potion",
    name: "Enlighten Potion",
    kind: "consumable",
    roll: 6,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your next Knowledge Roll.",
    source: "core",
    page: 132
  },
  {
    id: "minor-health-potion",
    name: "Minor Health Potion",
    kind: "consumable",
    roll: 7,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Clear 1d4 HP.",
    source: "core",
    page: 132
  },
  {
    id: "minor-stamina-potion",
    name: "Minor Stamina Potion",
    kind: "consumable",
    roll: 8,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Clear 1d4 Stress.",
    source: "core",
    page: 132
  },
  {
    id: "grindletooth-venom",
    name: "Grindletooth Venom",
    kind: "consumable",
    roll: 9,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can apply this venom to a weapon that deals physical damage to add a d6 to your next damage roll with that weapon.",
    source: "core",
    page: 132
  },
  {
    id: "varik-leaves",
    name: "Varik Leaves",
    kind: "consumable",
    roll: 10,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can eat these paired leaves to immediately gain 2 Hope.",
    source: "core",
    page: 132
  },
  {
    id: "vial-of-moondrip",
    name: "Vial of Moondrip",
    kind: "consumable",
    roll: 11,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "When you drink the contents of this vial, you can see in total darkness until your next rest.",
    source: "core",
    page: 132
  },
  {
    id: "unstable-arcane-shard",
    name: "Unstable Arcane Shard",
    kind: "consumable",
    roll: 12,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can make a Finesse Roll to throw this shard at a group of adversaries within Far range. Targets you succeed against take 1d20 magic damage.",
    source: "core",
    page: 132
  },
  {
    id: "potion-of-stability",
    name: "Potion of Stability",
    kind: "consumable",
    roll: 13,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can drink this potion to choose one additional downtime move.",
    source: "core",
    page: 132
  },
  {
    id: "improved-grindletooth-venom",
    name: "Improved Grindletooth Venom",
    kind: "consumable",
    roll: 14,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can apply this venom to a weapon that deals physical damage to add a d8 to your next damage roll with that weapon.",
    source: "core",
    page: 132
  },
  {
    id: "morphing-clay",
    name: "Morphing Clay",
    kind: "consumable",
    roll: 15,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can spend a Hope to use this clay, altering your face enough to make you unrecognizable until your next rest.",
    source: "core",
    page: 132
  },
  {
    id: "vial-of-darksmoke",
    name: "Vial of Darksmoke",
    kind: "consumable",
    roll: 16,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "When an adversary attacks you, use this vial and roll a number of d6s equal to your Agility. Add the highest result to your Evasion against the attack.",
    source: "core",
    page: 132
  },
  {
    id: "jumping-root",
    name: "Jumping Root",
    kind: "consumable",
    roll: 17,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Eat this root to leap up to Far range once without needing to roll.",
    source: "core",
    page: 132
  },
  {
    id: "snap-powder",
    name: "Snap Powder",
    kind: "consumable",
    roll: 18,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Mark a Stress and clear a HP.",
    source: "core",
    page: 132
  },
  {
    id: "health-potion",
    name: "Health Potion",
    kind: "consumable",
    roll: 19,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Clear 1d4+1 HP.",
    source: "core",
    page: 132
  },
  {
    id: "stamina-potion",
    name: "Stamina Potion",
    kind: "consumable",
    roll: 20,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Clear 1d4+1 Stress.",
    source: "core",
    page: 132
  },
  {
    id: "armor-stitcher",
    name: "Armor Stitcher",
    kind: "consumable",
    roll: 21,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can use this stitcher to spend any number of Hope and clear that many Armor Slots.",
    source: "core",
    page: 132
  },
  {
    id: "gill-salve",
    name: "Gill Salve",
    kind: "consumable",
    roll: 22,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can apply this salve to your neck to breathe underwater for a number of minutes equal to your level.",
    source: "core",
    page: 132
  },
  {
    id: "replication-parchment",
    name: "Replication Parchment",
    kind: "consumable",
    roll: 23,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "By touching this piece of parchment to another, you can perfectly copy the second parchment’s contents. Once used, this parchment becomes mundane paper.",
    source: "core",
    page: 132
  },
  {
    id: "improved-arcane-shard",
    name: "Improved Arcane Shard",
    kind: "consumable",
    roll: 24,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can make a Finesse Roll to throw this shard at a group of adversaries within Far range. Targets you succeed against take 2d20 magic damage.",
    source: "core",
    page: 132
  },
  {
    id: "major-stride-potion",
    name: "Major Stride Potion",
    kind: "consumable",
    roll: 25,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your Agility until your next rest.",
    source: "core",
    page: 132
  },
  {
    id: "major-bolster-potion",
    name: "Major Bolster Potion",
    kind: "consumable",
    roll: 26,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your Strength until your next rest.",
    source: "core",
    page: 132
  },
  {
    id: "major-control-potion",
    name: "Major Control Potion",
    kind: "consumable",
    roll: 27,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your Finesse until your next rest.",
    source: "core",
    page: 132
  },
  {
    id: "major-attune-potion",
    name: "Major Attune Potion",
    kind: "consumable",
    roll: 28,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your Instinct until your next rest.",
    source: "core",
    page: 132
  },
  {
    id: "major-charm-potion",
    name: "Major Charm Potion",
    kind: "consumable",
    roll: 29,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your Presence until your next rest.",
    source: "core",
    page: 132
  },
  {
    id: "major-enlighten-potion",
    name: "Major Enlighten Potion",
    kind: "consumable",
    roll: 30,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your Knowledge until your next rest.",
    source: "core",
    page: 132
  },
  {
    id: "blood-of-the-yorgi",
    name: "Blood of the Yorgi",
    kind: "consumable",
    roll: 31,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can drink this blood to disappear from where you are and immediately reappear at a point you can see within Very Far range.",
    source: "core",
    page: 132
  },
  {
    id: "homets-secret-potion",
    name: "Homet’s Secret Potion",
    kind: "consumable",
    roll: 32,
    rarities: ["uncommon", "rare", "legendary"],
    text: "After drinking this potion, the next successful attack you make critically succeeds.",
    source: "core",
    page: 132
  },
  {
    id: "redthorn-saliva",
    name: "Redthorn Saliva",
    kind: "consumable",
    roll: 33,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can apply this saliva to a weapon that deals physical damage to add a d12 to your next damage roll with that weapon.",
    source: "core",
    page: 132
  },
  {
    id: "channelstone",
    name: "Channelstone",
    kind: "consumable",
    roll: 34,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can use this stone to take a spell or grimoire from your vault, use it once, and return it to your vault.",
    source: "core",
    page: 132
  },
  {
    id: "mythic-dust",
    name: "Mythic Dust",
    kind: "consumable",
    roll: 35,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can apply this dust to a weapon that deals magic damage to add a d12 to your next damage roll with that weapon.",
    source: "core",
    page: 133
  },
  {
    id: "acidpaste",
    name: "Acidpaste",
    kind: "consumable",
    roll: 36,
    rarities: ["uncommon", "rare", "legendary"],
    text: "This paste eats away walls and other surfaces in bright flashes.",
    source: "core",
    page: 133
  },
  {
    id: "hopehold-flare",
    name: "Hopehold Flare",
    kind: "consumable",
    roll: 37,
    rarities: ["rare", "legendary"],
    text: "When you use this flare, allies within Close range roll a d6 when they spend a Hope. On a result of 6, they gain the effect of that Hope without spending it. The flare lasts until the end of the scene.",
    source: "core",
    page: 133
  },
  {
    id: "major-arcane-shard",
    name: "Major Arcane Shard",
    kind: "consumable",
    roll: 38,
    rarities: ["rare", "legendary"],
    text: "You can make a Finesse Roll to throw this shard at a group of adversaries within Far range. Targets you succeed against take 4d20 magic damage.",
    source: "core",
    page: 133
  },
  {
    id: "featherbone",
    name: "Featherbone",
    kind: "consumable",
    roll: 39,
    rarities: ["rare", "legendary"],
    text: "You can use this bone to control your falling speed for a number of minutes equal to your level.",
    source: "core",
    page: 133
  },
  {
    id: "circle-of-the-void",
    name: "Circle of the Void",
    kind: "consumable",
    roll: 40,
    rarities: ["rare", "legendary"],
    text: "Mark a Stress to create a void that extends up to Far range. No magic can be cast inside the void, and creatures within the void are immune to magic damage.",
    source: "core",
    page: 133
  },
  {
    id: "sun-tree-sap",
    name: "Sun Tree Sap",
    kind: "consumable",
    roll: 41,
    rarities: ["rare", "legendary"],
    text: "Consume this sap to roll a d6. On a result of 5–6, clear 2 HP. On a result of 2–4, clear 3 Stress. On a result of 1, see through the veil of death and return changed, gaining one scar.",
    source: "core",
    page: 133
  },
  {
    id: "dripfang-poison",
    name: "Dripfang Poison",
    kind: "consumable",
    roll: 42,
    rarities: ["rare", "legendary"],
    text: "A creature who consumes this poison takes 8d10 direct magic damage.",
    source: "core",
    page: 133
  },
  {
    id: "major-health-potion",
    name: "Major Health Potion",
    kind: "consumable",
    roll: 43,
    rarities: ["rare", "legendary"],
    text: "Clear 1d4+2 HP.",
    source: "core",
    page: 133
  },
  {
    id: "major-stamina-potion",
    name: "Major Stamina Potion",
    kind: "consumable",
    roll: 44,
    rarities: ["rare", "legendary"],
    text: "Clear 1d4+2 Stress.",
    source: "core",
    page: 133
  },
  {
    id: "ogre-musk",
    name: "Ogre Musk",
    kind: "consumable",
    roll: 45,
    rarities: ["rare", "legendary"],
    text: "You can use this musk to prevent anyone from tracking you by mundane or magical means until your next rest.",
    source: "core",
    page: 133
  },
  {
    id: "wingsprout",
    name: "Wingsprout",
    kind: "consumable",
    roll: 46,
    rarities: ["rare", "legendary"],
    text: "You gain magic wings that allow you to fly for a number of minutes equal to your level.",
    source: "core",
    page: 133
  },
  {
    id: "jar-of-lost-voices",
    name: "Jar of Lost Voices",
    kind: "consumable",
    roll: 47,
    rarities: ["rare", "legendary"],
    text: "You can open this jar to release a deafening echo of voices for a number of minutes equal to your Instinct. Creatures within Far range unprepared for the sound take 6d8 magic damage.",
    source: "core",
    page: 133
  },
  {
    id: "dragonbloom-tea",
    name: "Dragonbloom Tea",
    kind: "consumable",
    roll: 48,
    rarities: ["rare", "legendary"],
    text: "You can drink this tea to unleash a fiery breath attack. Make an Instinct Roll against all adversaries in front of you within Close range. Targets you succeed against take d20 physical damage using your Proficiency.",
    source: "core",
    page: 133
  },
  {
    id: "bridge-seed",
    name: "Bridge Seed",
    kind: "consumable",
    roll: 49,
    rarities: ["legendary"],
    text: "Thick vines grow from your location to a point of your choice within Far range, allowing you to climb up or across them. The vines dissipate on your next short rest.",
    source: "core",
    page: 133
  },
  {
    id: "sleeping-sap",
    name: "Sleeping Sap",
    kind: "consumable",
    roll: 50,
    rarities: ["legendary"],
    text: "You can drink this potion to fall asleep for a full night’s rest. You clear all Stress upon waking.",
    source: "core",
    page: 133
  },
  {
    id: "feast-of-xuria",
    name: "Feast of Xuria",
    kind: "consumable",
    roll: 51,
    rarities: ["legendary"],
    text: "You can eat this meal to clear all HP and Stress and gain 1d4 Hope.",
    source: "core",
    page: 133
  },
  {
    id: "bonding-honey",
    name: "Bonding Honey",
    kind: "consumable",
    roll: 52,
    rarities: ["legendary"],
    text: "This honey can be used to glue two objects together permanently.",
    source: "core",
    page: 133
  },
  {
    id: "shrinking-potion",
    name: "Shrinking Potion",
    kind: "consumable",
    roll: 53,
    rarities: ["legendary"],
    text: "You can drink this potion to halve your size until you choose to drop this form or your next rest. While in this form, you have a +2 bonus to Agility and a −1 penalty to your Proficiency.",
    source: "core",
    page: 133
  },
  {
    id: "growing-potion",
    name: "Growing Potion",
    kind: "consumable",
    roll: 54,
    rarities: ["legendary"],
    text: "You can drink this potion to double your size until you choose to drop this form or your next rest. While in this form, you have a +2 bonus to Strength and a +1 bonus to your Proficiency.",
    source: "core",
    page: 133
  },
  {
    id: "knowledge-stone",
    name: "Knowledge Stone",
    kind: "consumable",
    roll: 55,
    rarities: ["legendary"],
    text: "If you die while holding this stone, an ally can take a card from your loadout to place in their loadout or vault. After they take this knowledge, the stone crumbles.",
    source: "core",
    page: 133
  },
  {
    id: "sweet-moss",
    name: "Sweet Moss",
    kind: "consumable",
    roll: 56,
    rarities: ["legendary"],
    text: "You can consume this moss during a rest to clear 1d10 HP or 1d10 Stress.",
    source: "core",
    page: 133
  },
  {
    id: "blinding-orb",
    name: "Blinding Orb",
    kind: "consumable",
    roll: 57,
    rarities: ["legendary"],
    text: "You can activate this orb to create a flash of bright light. All targets within Close range become Vulnerable until they mark HP.",
    source: "core",
    page: 133
  },
  {
    id: "death-tea",
    name: "Death Tea",
    kind: "consumable",
    roll: 58,
    rarities: ["legendary"],
    text: "After you drink this tea, you instantly kill your target when you critically succeed on an attack. If you don’t critically succeed on an attack before your next long rest, you die.",
    source: "core",
    page: 133
  },
  {
    id: "mirror-of-marigold",
    name: "Mirror of Marigold",
    kind: "consumable",
    roll: 59,
    rarities: ["legendary"],
    text: "When you take damage, you can spend a Hope to negate that damage, after which the mirror shatters.",
    source: "core",
    page: 133
  },
  {
    id: "stardrop",
    name: "Stardrop",
    kind: "consumable",
    roll: 60,
    rarities: ["legendary"],
    text: "You can use this stardrop to summon a hailstorm of comets that deals 8d20 physical damage to all targets within Very Far range.",
    source: "core",
    page: 133
  },
  {
    id: "caltrops",
    name: "Caltrops",
    kind: "item",
    roll: 1,
    rarities: ["common"],
    text: "You can spread these caltrops in a Very Close area around you. A creature hastening through that area must mark a Stress.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "grapnel",
    name: "Grapnel",
    kind: "item",
    roll: 2,
    rarities: ["common", "uncommon"],
    text: "You gain advantage on action rolls to climb sheer surfaces.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "ball-bearings",
    name: "Ball Bearings",
    kind: "item",
    roll: 3,
    rarities: ["common", "uncommon", "rare"],
    text: "This pouch contains perfectly smooth metal spheres.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "box-of-dragon-dust",
    name: "Box of Dragon Dust",
    kind: "item",
    roll: 4,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This snuffbox is filled with combustible powder.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "nighthawkers-ring",
    name: "Nighthawker’s Ring",
    kind: "item",
    roll: 5,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Spend a Hope to activate the gemstone in this ring until the end of the scene. While active, the gemstone changes color to indicate the wearer’s proximity to hidden treasure: warm colors for near, cool colors for far.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "elven-spyglass",
    name: "Elven Spyglass",
    kind: "item",
    roll: 6,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can use this spyglass to magnify your vision a hundredfold.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "gourmet-granules",
    name: "Gourmet Granules",
    kind: "item",
    roll: 7,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This savory powder makes any food it’s sprinkled on delicious and healthy, no matter how bland or rotten it is.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "collapsible-pole",
    name: "Collapsible Pole",
    kind: "item",
    roll: 8,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can break down this 18-foot pole into six interlinked 3-foot segments.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "blackwing-quill",
    name: "Blackwing Quill",
    kind: "item",
    roll: 9,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This writing quill never runs out of ink or needs to be sharpened.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "silees-folding-knife",
    name: "Silee’s Folding Knife",
    kind: "item",
    roll: 10,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This 3-inch blade has an edge that easily cuts through anything except the handle it’s stored in.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "windup-toy",
    name: "Windup Toy",
    kind: "item",
    roll: 11,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This small mechanical device is shaped like a strixwolf pup and can be programmed to perform simple tricks.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "loaded-dice",
    name: "Loaded Dice",
    kind: "item",
    roll: 12,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can choose what result this set of weighted dice rolls with a successful Finesse Roll (14). If you roll with Fear, anyone watching knows the dice are loaded.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "hollowbark-horn",
    name: "Hollowbark Horn",
    kind: "item",
    roll: 13,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can blow this horn to summon a small woodland creature to perform a simple task.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "self-tying-rope",
    name: "Self-Tying Rope",
    kind: "item",
    roll: 14,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can command this rope to tie or untie itself.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "thiefs-compass",
    name: "Thief’s Compass",
    kind: "item",
    roll: 15,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This compass points the way toward the nearest exit while indoors and the closest entrance while outdoors.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "travelers-bell",
    name: "Traveler’s Bell",
    kind: "item",
    roll: 16,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Once per long rest, you can ring this bell to magically open the shortest safe path through rough terrain for 1 hour.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "mandragorian-torch",
    name: "Mandragorian Torch",
    kind: "item",
    roll: 17,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This torch gives off light only the bearer can see.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "boots-of-supple-mystique",
    name: "Boots of Supple Mystique",
    kind: "item",
    roll: 18,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "While wearing these boots, you don’t leave tracks or footprints.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "zephyrs-jar",
    name: "Zephyr’s Jar",
    kind: "item",
    roll: 19,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can open this empty jar during inclement weather to capture the storm and leave behind clear skies. The storm remains inside until unleashed by reopening the jar.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "returning-ring",
    name: "Returning Ring",
    kind: "item",
    roll: 20,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "When you throw your primary weapon while wearing this ring, the weapon appears in your hand immediately after the attack.",
    source: "hope-and-fear",
    page: 54
  },
  {
    id: "kingfishers-net",
    name: "Kingfisher’s Net",
    kind: "item",
    roll: 21,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Once per long rest, you can use this net to scoop one live fish out of any amount of water, no matter how unlikely it is for that water to have fish in it.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "titans-girdle",
    name: "Titan’s Girdle",
    kind: "item",
    roll: 22,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Once per scene, you can activate this girdle to gain a +1 bonus to your Proficiency for your next attack.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "iron-veil",
    name: "Iron Veil",
    kind: "item",
    roll: 23,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This chain-link head covering renders the wearer invisible to fey creatures.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "furball-bag",
    name: "Furball Bag",
    kind: "item",
    roll: 24,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "Once per rest, you can produce 2d20 harmless, cat-sized fur creatures of indeterminate origin and species from this bag.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "whisperstep-anklet",
    name: "Whisperstep Anklet",
    kind: "item",
    roll: 25,
    rarities: ["uncommon", "rare", "legendary"],
    text: "This anklet makes your steps silent as long as you don’t move faster than walking speed.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "enchanters-loupe",
    name: "Enchanter’s Loupe",
    kind: "item",
    roll: 26,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can use this loupe to see through illusions and enchantments.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "eschers-mirrorball",
    name: "Escher’s Mirrorball",
    kind: "item",
    roll: 27,
    rarities: ["uncommon", "rare", "legendary"],
    text: "Once per long rest, you can command this fist-sized silver orb to capture an omnidirectional image of its surroundings on its surface. This image lasts until your next long rest.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "cheaters-coin",
    name: "Cheater’s Coin",
    kind: "item",
    roll: 28,
    rarities: ["uncommon", "rare", "legendary"],
    text: "When you flip this coin, you can spend a Hope to determine which side it lands on.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "gravewardens-bell",
    name: "Gravewarden’s Bell",
    kind: "item",
    roll: 29,
    rarities: ["uncommon", "rare", "legendary"],
    text: "This bell rings when a ghost or undead creature moves within Far range of it.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "reliquary-of-the-sightless-saint",
    name: "Reliquary of the Sightless Saint",
    kind: "item",
    roll: 30,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You gain a +1 bonus to your Hope Die when you make the Risk It All death move.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "map-of-revelation",
    name: "Map of Revelation",
    kind: "item",
    roll: 31,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can attune this map to one creature at a time. The map always shows the attuned creature’s location.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "dagginaes-obsidian-slate",
    name: "Dagginae’s Obsidian Slate",
    kind: "item",
    roll: 32,
    rarities: ["uncommon", "rare", "legendary"],
    text: "This wafer-thin sheet of volcanic glass is used by archivists to keep notes. Any information etched onto its surface disappears but can be recalled via a command you set.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "gadimans-backpack",
    name: "Gadiman’s Backpack",
    kind: "item",
    roll: 33,
    rarities: ["uncommon", "rare", "legendary"],
    text: "Once per rest, you can spend a Hope to conjure a mundane item up to a cubic foot in size inside this satchel.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "eclipse-coin",
    name: "Eclipse Coin",
    kind: "item",
    roll: 34,
    rarities: ["uncommon", "rare", "legendary"],
    text: "Once per rest, flip a coin. On heads, you gain a +1 bonus to attack rolls until your next successful attack. On tails, you gain +1 to your Evasion until an attack fails against you.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "sorcerers-hat",
    name: "Sorcerer’s Hat",
    kind: "item",
    roll: 35,
    rarities: ["uncommon", "rare", "legendary"],
    text: "This conical blue hat is covered in silver stars. Once per rest, you can cast a spell from your vault with a Recall Cost equal to or less than your tier. This doesn’t work for permanently vaulted cards.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "ghoulskin-gloves",
    name: "Ghoulskin Gloves",
    kind: "item",
    roll: 36,
    rarities: ["uncommon", "rare", "legendary"],
    text: "When you attack with a physical weapon while wearing these gloves, the damage is considered both physical and magic.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "gloves-of-alacrity",
    name: "Gloves of Alacrity",
    kind: "item",
    roll: 37,
    rarities: ["rare", "legendary"],
    text: "When you would mark a Stress to reload a weapon, you don’t mark it.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "insomniacs-periapt",
    name: "Insomniac’s Periapt",
    kind: "item",
    roll: 38,
    rarities: ["rare", "legendary"],
    text: "When you take a rest without clearing Hit Points or Stress, you gain a +2 bonus to attack and damage rolls until your next rest.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "wildriders-saddle",
    name: "Wildrider’s Saddle",
    kind: "item",
    roll: 39,
    rarities: ["rare", "legendary"],
    text: "This saddle grants any animal it’s strapped onto the ability to understand their rider’s commands.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "soul-twin-circlets",
    name: "Soul-Twin Circlets",
    kind: "item",
    roll: 40,
    rarities: ["rare", "legendary"],
    text: "Two creatures can wear this pair of circlets. You can spend a Hope to switch places with whoever is wearing the other circlet.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "namers-oracle",
    name: "Namer’s Oracle",
    kind: "item",
    roll: 41,
    rarities: ["rare", "legendary"],
    text: "Once per session, you can roll this set of runic dice to reveal the full name of the last person you touched.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "crucible-frames",
    name: "Crucible Frames",
    kind: "item",
    roll: 42,
    rarities: ["rare", "legendary"],
    text: "These eyeglasses reveal weak points in objects and creatures. Three times per rest, you can spend a Hope to gain advantage on an attack roll.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "two-faced-aegis-brooch",
    name: "Two-Faced Aegis Brooch",
    kind: "item",
    roll: 43,
    rarities: ["rare", "legendary"],
    text: "Once per rest, flip a coin. On heads, you become immune to the next physical damage you take. On tails, you become immune to the next magic damage you take.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "knockback-bracelets",
    name: "Knockback Bracelets",
    kind: "item",
    roll: 44,
    rarities: ["rare", "legendary"],
    text: "On a successful weapon attack, you can knock your target back up to Close range from their location.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "force-disc",
    name: "Force Disc",
    kind: "item",
    roll: 45,
    rarities: ["rare", "legendary"],
    text: "This shimmering two-dimensional disc of magical force has a 4-foot diameter and is magically tethered to a pebble. The disc always floats 3 feet north of, and at the same elevation as, the pebble. The pebble has a mass equal to one-hundredth of the total mass carried by the disc.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "molepaw-mittens",
    name: "Molepaw Mittens",
    kind: "item",
    roll: 46,
    rarities: ["rare", "legendary"],
    text: "Spend a Hope to swim through earth as if it were water for the next 10 minutes.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "timekeepers-pendant",
    name: "Timekeeper’s Pendant",
    kind: "item",
    roll: 47,
    rarities: ["rare", "legendary"],
    text: "You can choose an additional downtime move each rest.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "iron-dagger-pendant",
    name: "Iron Dagger Pendant",
    kind: "item",
    roll: 48,
    rarities: ["rare", "legendary"],
    text: "Once per long rest, you can spend a Hope to tell the pendant a creature’s name. The pendant gently pulls you toward that creature’s current location until your next long rest.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "collar-of-ascendancy",
    name: "Collar of Ascendancy",
    kind: "item",
    roll: 49,
    rarities: ["legendary"],
    text: "An animal who wears this collar gains the ability to speak and understand common speech.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "temporal-sanctuary",
    name: "Temporal Sanctuary",
    kind: "item",
    roll: 50,
    rarities: ["legendary"],
    text: "A PC who takes a rest in the temporal sanctuary can choose an additional downtime move.",
    source: "hope-and-fear",
    page: 55
  },
  {
    id: "heros-helm",
    name: "Hero’s Helm",
    kind: "item",
    roll: 51,
    rarities: ["legendary"],
    text: "When you critically succeed on an attack, all allies within Close range gain a Hope.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "rings-of-friendship",
    name: "Rings of Friendship",
    kind: "item",
    roll: 52,
    rarities: ["legendary"],
    text: "Two creatures can wear this pair of rings shaped like coiled snakes. You can spend the Hope of whoever is wearing the other ring (with their permission) as if it were your own.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "rings-of-camaraderie",
    name: "Rings of Camaraderie",
    kind: "item",
    roll: 53,
    rarities: ["legendary"],
    text: "Two creatures can wear this pair of wooden rings. You can mark the Stress of whoever is wearing the other ring (with their permission) as if it were your own.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "rings-of-alliance",
    name: "Rings of Alliance",
    kind: "item",
    roll: 54,
    rarities: ["legendary"],
    text: "Two creatures can wear this pair of rose gold rings. Once per session, you can initiate a Tag Team Roll with whoever is wearing the other ring without spending Hope or counting against your session limit for Tag Team Rolls.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "phobophages-circlet",
    name: "Phobophage’s Circlet",
    kind: "item",
    roll: 55,
    rarities: ["legendary"],
    text: "When the GM spends a Fear, roll a d4. Once per scene on a result of 4, you clear a Stress.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "quillshawl",
    name: "Quillshawl",
    kind: "item",
    roll: 56,
    rarities: ["legendary"],
    text: "If an adversary attacks you within Melee range, they must succeed on a Reaction Roll (12) or mark a Hit Point.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "warp-pendant",
    name: "Warp Pendant",
    kind: "item",
    roll: 57,
    rarities: ["legendary"],
    text: "Once per rest, mark a Stress to teleport to a location you can clearly see.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "portal-frames",
    name: "Portal Frames",
    kind: "item",
    roll: 58,
    rarities: ["legendary"],
    text: "This pair of small ornate frames, one red and one blue, are connected. Anything that passes into one exits from the other.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "communion-relic",
    name: "Communion Relic",
    kind: "item",
    roll: 59,
    rarities: ["legendary"],
    text: "Once per rest, you can spend a Hope to use an ally’s Experience as if it were your own. You can carry only one relic.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "augurs-relic",
    name: "Augur’s Relic",
    kind: "item",
    roll: 60,
    rarities: ["legendary"],
    text: "Once per long rest, you can activate your Hope feature without spending Hope. You can carry only one relic.",
    source: "hope-and-fear",
    page: 56
  },
  {
    id: "warding-candle",
    name: "Warding Candle",
    kind: "consumable",
    roll: 1,
    rarities: ["common"],
    text: "You can light this candle to fill an area within Close range with a halo of light. A creature outside the halo can’t enter it if they have ill intent toward a creature within it. The candle burns for an hour.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "iridian-dust",
    name: "Iridian Dust",
    kind: "consumable",
    roll: 2,
    rarities: ["common", "uncommon"],
    text: "This multicolored powder sticks to everything and prevents creatures covered in it from becoming Hidden.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "verglasian-seed",
    name: "Verglasian Seed",
    kind: "consumable",
    roll: 3,
    rarities: ["common", "uncommon", "rare"],
    text: "You can use this ice shard to instantly freeze an area of water up to Close range.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "cupbearers-bezoar",
    name: "Cupbearer’s Bezoar",
    kind: "consumable",
    roll: 4,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can swallow this bezoar to become immune to poisons until your next long rest.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "mossmantle-potion",
    name: "Mossmantle Potion",
    kind: "consumable",
    roll: 5,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can drink this tea to perfectly blend into natural environments until your next rest.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "lyrebird-lozenge",
    name: "Lyrebird Lozenge",
    kind: "consumable",
    roll: 6,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can dissolve this lozenge in your mouth to perfectly mimic any voice you’ve heard until the end of the scene.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "vial-of-featherfall",
    name: "Vial of Featherfall",
    kind: "consumable",
    roll: 7,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can drink this potion to ignore damage from falling for the next 10 minutes.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "chimeric-saliva",
    name: "Chimeric Saliva",
    kind: "consumable",
    roll: 8,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can apply this saliva to a weapon that deals physical damage to change its damage type to magic until your next rest.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "packet-of-space-dust",
    name: "Packet of Space Dust",
    kind: "consumable",
    roll: 9,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "This dust causes anything it covers to become lighter than air. One packet contains enough dust to cover the contents of a picnic basket, and the effects last for an hour.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "pipeweed",
    name: "Pipeweed",
    kind: "consumable",
    roll: 10,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "When you choose the Clear Stress downtime move during a short rest, you can smoke this non-intoxicating leaf to clear an additional Stress. Any other PCs who chose the Clear Stress downtime move also gain this benefit.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "deathseers-powder",
    name: "Deathseer’s Powder",
    kind: "consumable",
    roll: 11,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can sprinkle this powder over a recently deceased corpse to conjure a spectral reprise of their final minute of life.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "slayers-salt",
    name: "Slayer’s Salt",
    kind: "consumable",
    roll: 12,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can spread this salt in a line along windowsills or thresholds to create a magical barrier that undead creatures can’t cross until the line is broken.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "yakamel-milk",
    name: "Yakamel Milk",
    kind: "consumable",
    roll: 13,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "After consuming this milk, the next time you clear 1 or more Hit Points, you clear an additional Hit Point.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "glowmoss-mushroom",
    name: "Glowmoss Mushroom",
    kind: "consumable",
    roll: 14,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can break this mushroom into pieces, causing it to glow bright blue until your next long rest.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "red-ooze-oil",
    name: "Red Ooze Oil",
    kind: "consumable",
    roll: 15,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can coat your weapon in this oil. The next successful attack you make with this weapon deals an extra 1d8 magic damage and temporarily Ignites the target. While Ignited, the target takes 1d4 magic damage when they take the spotlight.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "instant-camp",
    name: "Instant Camp",
    kind: "consumable",
    roll: 16,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can unfold this small mechanical box into a camping tent large enough to safely house six people. The tent collapses at the end of your next long rest.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "bundle-of-spiderlegs",
    name: "Bundle of Spiderlegs",
    kind: "consumable",
    roll: 17,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can eat these spiderlegs to walk on walls until your next rest.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "ciscan-fog-bottle",
    name: "Ciscan Fog Bottle",
    kind: "consumable",
    roll: 18,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can break this jar to fill the area within Close range with magical mist. A creature who enters the mist clears a Stress and becomes Hidden.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "snapthorn-seed",
    name: "Snapthorn Seed",
    kind: "consumable",
    roll: 19,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can throw this seed at a point you can see. It explodes into a tangle of binding vines that temporarily Restrains all creatures within Close range of that point.",
    source: "hope-and-fear",
    page: 57
  },
  {
    id: "sprite-bottle",
    name: "Sprite Bottle",
    kind: "consumable",
    roll: 20,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "When you mark your last Hit Point, this bottle shatters to release the Sprite inside. The Sprite clears all your Hit Points before fading from the Mortal Realm.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "gravity-bomb",
    name: "Gravity Bomb",
    kind: "consumable",
    roll: 21,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can throw this peach-sized mechanical orb at a point within Far range. It implodes and pulls all creatures and objects within Close range of that point into Melee range with it.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "gossip-flower",
    name: "Gossip Flower",
    kind: "consumable",
    roll: 22,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can plant this seed in soil. It instantly grows into a small flower that records everything it hears for up to one week. When plucked, the flower recites what it recorded in real time, then withers.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "displacement-token",
    name: "Displacement Token",
    kind: "consumable",
    roll: 23,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can swallow this token to conjure two illusions of yourself that you can control. Each illusion lasts until it takes damage or until your next rest.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "night-hags-dust",
    name: "Night Hag’s Dust",
    kind: "consumable",
    roll: 24,
    rarities: ["common", "uncommon", "rare", "legendary"],
    text: "You can blow this dust in an adversary’s face to prevent them from clearing Stress until your next long rest.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "self-sewing-thread",
    name: "Self-Sewing Thread",
    kind: "consumable",
    roll: 25,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can use this thread to clear either a Hit Point or 2 Armor Slots.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "stonemasons-fortune",
    name: "Stonemason’s Fortune",
    kind: "consumable",
    roll: 26,
    rarities: ["uncommon", "rare", "legendary"],
    text: "When you throw this gray brick on the ground, it immediately grows into a 6-foot-tall, 10-foot-wide, and 2-foot-deep wall of solid stone.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "mnemonic-potion",
    name: "Mnemonic Potion",
    kind: "consumable",
    roll: 27,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can drink this potion to Utilize an Experience without spending a Hope.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "salamander-salve",
    name: "Salamander Salve",
    kind: "consumable",
    roll: 28,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can apply this salve to your skin to make yourself immune to heat until your next rest.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "green-ooze-oil",
    name: "Green Ooze Oil",
    kind: "consumable",
    roll: 29,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can coat your weapon in this oil. The next successful attack you make with this weapon deals an extra 1d8 magic damage and temporarily Corrodes the target. While Corroded, the target gains a −2 penalty to their damage thresholds.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "sunlight-orb",
    name: "Sunlight Orb",
    kind: "consumable",
    roll: 30,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can shatter this orb to make the area within Very Far range appear as though it’s sunlit daytime for the next 24 hours.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "moonlight-orb",
    name: "Moonlight Orb",
    kind: "consumable",
    roll: 31,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can shatter this orb to make the area within Very Far range appear as though it’s moonlit nighttime for the next 24 hours.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "midas-flask",
    name: "Midas Flask",
    kind: "consumable",
    roll: 32,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can pour this small flask of alchemical liquid over a mundane item to instantly transmute it into a handful of gold.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "staff-of-reversal",
    name: "Staff of Reversal",
    kind: "consumable",
    roll: 33,
    rarities: ["uncommon", "rare", "legendary"],
    text: "You can break this staff against the ground to reverse one magical transformation or effect within Far range.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "berserkers-brew",
    name: "Berserker’s Brew",
    kind: "consumable",
    roll: 34,
    rarities: ["uncommon", "rare", "legendary"],
    text: "When you drink this dram of liquid, you gain a bonus to your Strength and a penalty to your Finesse and Knowledge equal to your Instinct (minimum 1). This effect lasts until you make a death move or until your next rest.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "emberite-shard",
    name: "Emberite Shard",
    kind: "consumable",
    roll: 35,
    rarities: ["uncommon", "rare", "legendary"],
    text: "Choose a point within Far range. All targets within Close range of that point must succeed on a Reaction Roll (16) or take 3d6 magic damage and become temporarily Ablaze. While Ablaze, a creature must roll a d4 whenever they make an action roll. On a result of 1, they mark a Hit Point. On a result of 4, they clear the Ablaze condition.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "arcticite-shard",
    name: "Arcticite Shard",
    kind: "consumable",
    roll: 36,
    rarities: ["uncommon", "rare", "legendary"],
    text: "Choose a point within Far range. All targets within Close range of that point must succeed on a Reaction Roll (16) or take 3d6 magic damage and become temporarily Restrained by ice.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "fulgurite-shard",
    name: "Fulgurite Shard",
    kind: "consumable",
    roll: 37,
    rarities: ["rare", "legendary"],
    text: "Choose a point within Far range. All targets within Close range of that point must succeed on a Reaction Roll (16) or take 3d6 magic damage and mark 1d4 Stress as lightning crackles through the area.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "demiurges-draught",
    name: "Demiurge’s Draught",
    kind: "consumable",
    roll: 38,
    rarities: ["rare", "legendary"],
    text: "You can drink this draught to gain a +1 bonus to your Proficiency for your next successful attack roll.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "cockerel-claw-tea",
    name: "Cockerel Claw Tea",
    kind: "consumable",
    roll: 39,
    rarities: ["rare", "legendary"],
    text: "You can drink this tea to refresh your features as if you had taken a long rest.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "potion-of-vigilance",
    name: "Potion of Vigilance",
    kind: "consumable",
    roll: 40,
    rarities: ["rare", "legendary"],
    text: "You can drink this potion to gain a +1 bonus to your Evasion until you mark a Hit Point.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "cacophonous-concoction",
    name: "Cacophonous Concoction",
    kind: "consumable",
    roll: 41,
    rarities: ["rare", "legendary"],
    text: "When you drink this potion, anything you say or do in the next hour becomes impossible for a witness to recount. Any attempts they make to communicate what they saw, heard, or otherwise sensed comes out garbled or nonsensical.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "nightmare-mead",
    name: "Nightmare Mead",
    kind: "consumable",
    roll: 42,
    rarities: ["rare", "legendary"],
    text: "You can drink this potion to discover the deepest fear of the next person you make eye contact with. When you do, the GM gains a Fear.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "stake-of-abjuration",
    name: "Stake of Abjuration",
    kind: "consumable",
    roll: 43,
    rarities: ["rare", "legendary"],
    text: "You can hammer this stake into the ground and make a proclamation. Until your next rest, a creature within Far range of the stake who transgresses that proclamation must mark a Stress. The stake lasts until your next rest, then it shatters.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "psychopomps-shroud",
    name: "Psychopomp’s Shroud",
    kind: "consumable",
    roll: 44,
    rarities: ["rare", "legendary"],
    text: "You can place this shroud over the corpse of a recently deceased creature. The creature’s spirit enters the shroud and becomes your spectral assistant until the next sunrise, when they pass through the veil of death and take the shroud with them.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "phial-of-deep-ink",
    name: "Phial of Deep Ink",
    kind: "consumable",
    roll: 45,
    rarities: ["rare", "legendary"],
    text: "You can drink this bottle of ink to transform into a cephalopod of roughly your size for the next hour. You gain rubbery skin, soft bones, the ability to breathe underwater, and new limbs until you have eight total.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "mesmers-tonic",
    name: "Mesmer’s Tonic",
    kind: "consumable",
    roll: 46,
    rarities: ["rare", "legendary"],
    text: "When you drink this tonic, the only thing you can hear until your next rest are the surface thoughts of creatures within Very Close range.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "invisibility-potion",
    name: "Invisibility Potion",
    kind: "consumable",
    roll: 47,
    rarities: ["rare", "legendary"],
    text: "You are Hidden until you deal damage to another creature or until your next rest.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "formoid-serum",
    name: "Formoid Serum",
    kind: "consumable",
    roll: 48,
    rarities: ["rare", "legendary"],
    text: "You can drink this potion to become a swarm of 16 million ants until the end of the scene. You keep and have access to all equipment, loot, and features.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "steelskin-salve",
    name: "Steelskin Salve",
    kind: "consumable",
    roll: 49,
    rarities: ["legendary"],
    text: "You can apply this salve to your skin to gain a bonus to your damage thresholds equal to your tier until the end of the scene.",
    source: "hope-and-fear",
    page: 58
  },
  {
    id: "godlings-pomelo",
    name: "Godling’s Pomelo",
    kind: "consumable",
    roll: 50,
    rarities: ["legendary"],
    text: "You can eat this citrus fruit to clear all Hit Points and Stress.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "snakeskin-spirit",
    name: "Snakeskin Spirit",
    kind: "consumable",
    roll: 51,
    rarities: ["legendary"],
    text: "You can drink this potion to slough off your outer layer of skin and heal a scar.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "magic-users-malison",
    name: "Magic-User’s Malison",
    kind: "consumable",
    roll: 52,
    rarities: ["legendary"],
    text: "When you release this spellcaster’s trapped soul, you can cast one spell from a card in your vault as if it were in your loadout. This doesn’t work for permanently vaulted cards.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "quintessential-severant",
    name: "Quintessential Severant",
    kind: "consumable",
    roll: 53,
    rarities: ["legendary"],
    text: "You can use this magic blade to cut one magical or metaphysical bond, such as an enchantment, contract, magical tether, or divine oath. When you do, the blade shatters.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "mask-of-the-echoed-self",
    name: "Mask of the Echoed Self",
    kind: "consumable",
    roll: 54,
    rarities: ["legendary"],
    text: "You can wear this mask during your next level up to swap the values of any of your traits. When you do, the mask becomes your permanent face.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "necroprancers-bell",
    name: "Necroprancer’s Bell",
    kind: "consumable",
    roll: 55,
    rarities: ["legendary"],
    text: "You can break this rusted, clapperless bell against the ground to summon a skeletal steed that climbs out of the earth and serves you until the next sunrise.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "drakemantle",
    name: "Drakemantle",
    kind: "consumable",
    roll: 56,
    rarities: ["legendary"],
    text: "You can use this enchanted ancient dragon hide to gain draconic characteristics until the end of the scene, when the hide falls aways in tatters. Until then, you can fly and gain a +5 bonus to your damage thresholds and a +1 bonus to your Proficiency.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "gamblers-fallacy",
    name: "Gambler’s Fallacy",
    kind: "consumable",
    roll: 57,
    rarities: ["legendary"],
    text: "You can spend any number of handfuls of gold by placing them into this slotted ceramic jar shaped like a pig. When you throw the jar at a point within Far range, it explodes and deals 1d20 magic damage for each handful of gold spent to all creatures within Close range of that point. All gold within the jar is destroyed.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "lionheart-tonic",
    name: "Lionheart Tonic",
    kind: "consumable",
    roll: 58,
    rarities: ["legendary"],
    text: "You can drink this tonic to gain a +1 bonus to your Proficiency until you roll with Fear.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "tears-of-the-undying-hero",
    name: "Tears of the Undying Hero",
    kind: "consumable",
    roll: 59,
    rarities: ["legendary"],
    text: "When you drink this potion, death can’t touch you until your next long rest. When you would mark your last Hit Point, instead of making a death move, you make one final action roll before falling into a dreamless slumber until an ally chooses the Tend to Wounds downtime move to clear your Hit Points.",
    source: "hope-and-fear",
    page: 59
  },
  {
    id: "featherstep-potion",
    name: "Featherstep Potion",
    kind: "consumable",
    roll: 60,
    rarities: ["legendary"],
    text: "You can drink this potion to sprout small wings from your ankles that give you a bonus to your Evasion equal to your tier until your next rest.",
    source: "hope-and-fear",
    page: 59
  }
];
