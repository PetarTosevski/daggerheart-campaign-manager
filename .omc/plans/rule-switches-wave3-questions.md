# Rule switches, wave 3: the Book-only rules (questions for the user)

Epic dcm-bxp.134 (dcm-jh6d part A). Written 2026-11-09. Nothing here is built yet.

**What this wave is.** You asked that every rule in the Core Book and Hope & Fear become a House rules switch. Waves 1
and 2 built the 27 switchable rules and the 10 optional rules (`WIRED_RULES` in
`src/components/config/sections/rules/model.ts`). What is left are the 34 rules the registry
(`src/lib/rules/registry.ts`) still lists as **Book only**: read-only rows with their page.

**Same meanings as before** (`.omc/plans/rule-registry-list.md`, `.omc/plans/rule-switches-briefs.md`):

- **Book**: the app does what the book says.
- **Variant**: another way the app can do it. Printed in a book unless marked *not in the books*.
- **Manual**: the app stops doing it and posts a GM-only note in the feed instead ("Mira rolled a critical: gain
  1 Hope and clear 1 Stress?"). No blocking prompt. Undoing the action undoes the note.
- **Read-only**: a row with its page and no switch, because a Manual mode would break the app or has nothing to stop.

**Page numbers** are printed page numbers, checked in the book text. CB = Core Book, HF = Hope & Fear.

## The list, checked against the code

The list handed over had 37 ids. Three are **mode ids, not rules**, and are left out:

- `extendedDowntime`: a mode of F2 `fearFromRests` (already built).
- `disadvantage` and `difficulty`: modes of M3 `darkness` (already built).

The other 34 are exactly the registry's `kind: "bookOnly"` rules. This document proposes:

| | Count | Rules |
|---|---|---|
| **Switch (needs your answer)** | 15 | R2, R6, R7, R8, R10, F4, F5, D7, C4, T1, T3, X3, M4, L3, W3 |
| **Read-only (recommended)** | 19 | R1, R4, R5, R9, R11, F1, D1, D3, A2, A3, C3, T5, S3, L1, L2, K2, K3, E1, W8 |

Each switch has one question below, with the recommended answer in **bold** and first. The 19 read-only rows share
one question at the end (Q16).

---

## 1. Rolls & dice

### R2 `criticalSuccess`: "Matching dice = critical"

> CB p.90: "When you roll the Duality Dice and both dice roll the same number, that is a critical success. A critical
> success counts as a roll with Hope, even if you would've otherwise failed because the total is lower than the roll's
> Difficulty. When you critically succeed on a roll, along with gaining a Hope, you also clear a Stress from your
> character sheet."

**Today: automated.** `dualityOutcome` / `actionOutcome` in `src/lib/domain/duality.ts` make doubles a success;
`dualityEffects` in `src/lib/domain/dice/index.ts` gives +1 Hope and clears 1 Stress. Every PC roll path calls it:
`convex/lib/rolls.ts` (dice box), `convex/rolls.ts` (Tag Team), `convex/lib/combatActions.ts` (attacks),
`src/lib/domain/card-effects/run.ts` (card and feature rolls). Your R3 answer (2026-11-06) already says R3 Manual keeps
the critical's Hope and Stress, because that part is R2.

**Modes:** Book · Manual. Manual leaves the Hope and the cleared Stress to the GM: the roll still counts as a success
with Hope (S1, countdowns and R10 critical damage read that), but the sheet doesn't change, and the GM gets "Mira rolled
a critical: gain 1 Hope and clear 1 Stress?". Making "doubles always succeed" Manual would break every rule that reads
the outcome, so that part stays Book.

**Q1. R2 Manual: what stops?**
- **(a) Only the Hope and the cleared Stress. A critical still succeeds and still counts as a roll with Hope. The GM
  gets a note.**
- (b) As (a), and the player gets no note either: the player adds the Hope and clears the Stress on the sheet.
- (c) Keep R2 read-only.

### R6 `experienceCost`: "Experiences cost Hope"

> CB p.90: "You can spend a Hope to use one of your relevant Experiences on an action or reaction roll, adding its
> modifier to the result. If more than one Experience applies to the situation, you can spend an additional Hope for
> each Experience you want to use."

**Today: automated.** `experienceBonus` (`src/lib/domain/dice/index.ts`) costs 1 Hope per Experience, and
`spendHope` refuses with NOT_ENOUGH_HOPE. Called from `convex/lib/rolls.ts` (dice box and attacks) and
`convex/lib/cardRunner.ts` (card and feature rolls).

**Modes:** Book · Manual. Manual adds the modifier without taking Hope and without refusing at 0 Hope. The GM gets
"Mira used Stealthy (+2): spend 1 Hope?", and the player removes the Hope on the sheet.

**Q2. R6 Manual.**
- **(a) As above: the modifier is added, no Hope is taken, the GM gets a note.**
- (b) Hope is still taken when the player has it. Manual only removes the refusal at 0 Hope, and the GM gets "Mira used
  an Experience with no Hope".
- (c) Keep R6 read-only.

### R7 `helpAnAlly`: "Help an Ally"

> CB p.90: "You can spend a Hope to Help an Ally who is making an action roll you could feasibly support. When you do
> this, describe how you're helping and roll a d6 advantage die … Any number of PCs can Help an Ally as long as they
> spend a Hope to do so. … If the ally has gained advantage on a roll from multiple sources, they take the highest of
> all the advantage dice rolled and add the result to their action roll."
> CB p.99: "other characters can't help you on a reaction roll".

**Today: partly automated.** The dice math is automated: `advantagePlan` / `rollAdvantage` in
`src/lib/domain/dice/index.ts` keep the highest die, and `rollDuality` refuses help on a reaction roll. **The helpers'
Hope is never spent.** The roller sets a "Help dice" counter (`src/components/party/dice/dice-box.tsx`, the `help`
field in `convex/lib/rolls.ts` and `convex/lib/combatActions.ts`), and each helper is expected to remove 1 Hope on
their own sheet. Nobody is named and nothing is checked.

**Modes:** Book · Manual. Book needs new work: the roll names its helpers and takes 1 Hope from each. Manual is today's
counter, and the GM gets "2 PCs helped Mira: each spends 1 Hope?".

**Q3. How should Book name the helpers?**
- **(a) The roller ticks the helping PCs in the dice box (and the attack panel). The app takes 1 Hope from each and
  refuses the roll if one of them has none. Each helper sees "You helped Mira (−1 Hope)" in the feed. Undoing the roll
  gives the Hope back.**
- (b) The helper offers help from their own screen with a "Help Mira" button while Mira's roll is open. Fairer, but the
  roll has to wait for the helpers. This is a bigger build.
- (c) Keep today's counter as Book (helpers pay on their own sheets) and give R7 no Manual. In effect, R7 stays read-only.

### R8 `tagTeam`: "Tag Team roll"

> CB p.97: "Once per session, each player can choose to spend 3 Hope and initiate a Tag Team Roll between their
> character and another PC. … You both make separate action rolls, but before resolving the roll's outcome, choose one
> of the rolls to apply for both of your results. On a roll with Hope, all PCs involved gain a Hope. On a roll with
> Fear, the GM gains a Fear for each PC involved." Tip: "Though you can only initiate one Tag Team Roll per session, you
> can be involved in multiple Tag Team Rolls."

**Today: automated.** `convex/rolls.ts` `tagTeam` takes 3 Hope (`TAG_TEAM_HOPE`) and refuses a second Tag Team in the
same session (`featureUses` key `tagTeam`, until `session`). `tagTeamApply` applies the chosen roll to both PCs. UI:
`src/components/party/dice/tag-team.tsx`.

**Modes:** Book · *No session limit* (**not in the books**; a common table tweak) · Manual. The variant still takes
the 3 Hope but allows more than one Tag Team per session. Manual takes no Hope and checks no limit. The GM gets "Mira
started a Tag Team (2nd this session): spend 3 Hope?". Both rolls, the pick and the shared result work in every mode.

**Q4. R8 modes.**
- **(a) Book · No session limit (not in the books) · Manual, as above.**
- (b) Book · Manual only.
- (c) Keep R8 read-only.

### R10 `criticalDamage`: "Critical damage"

> CB p.98: "If your attack roll critically succeeds, your attack deals extra damage! Start with the highest possible
> value the damage dice can roll, and then make a damage roll as usual, adding it to that value."
> CB p.148: "Whenever you roll a 20 on the d20, your roll automatically succeeds. If you critically succeed on an attack
> roll, you also deal extra damage. Start with the highest possible value the damage dice can roll, and then make a
> damage roll as usual."

**Today: automated, PCs and adversaries.** Every damage roll goes through `rollDamage` in
`src/lib/domain/dice/index.ts` (`critical: true` adds the dice's maximum). Callers: `convex/lib/rolls.ts` (PC damage),
`src/lib/domain/card-effects/run.ts` (card damage), `src/lib/domain/adversary-actions/attack.ts` and
`convex/lib/adversaryHits.ts` (adversary damage).

**Modes:** Book · Manual. Manual rolls a critical like a normal hit, and the GM gets "Critical: add 16 (the dice's
maximum)?". The GM then fixes the HP by hand. A natural 20 still hits (R11 stays read-only).

**Q5. R10 modes.**
- **(a) Book · Manual, for PCs and adversaries alike.**
- (b) Add a variant: *double the damage dice instead* (**not in the books**, the familiar d20 habit).
- (c) Keep R10 read-only.

---

## 2. Hope & Fear (the GM's Fear costs)

### F4 `adversaryExperienceFear`: "Adversary Experience costs Fear"

> CB p.154: "When making a roll for an adversary, if their Experience would apply to the situation at hand, you can
> spend a Fear and add the Experience's modifier to the roll."

**Today: automated.** `convex/lib/adversaryActions.ts` (`experienceFear`, about line 1068) asks the GM to confirm the
Fear (`confirmFear`) and refuses with NOT_ENOUGH_FEAR.

### F5 `fearFeatures`: "Fear features cost Fear"

> CB p.154: "You can use an adversary's Fear Features by spending the indicated number of Fear. … You can use an
> environment's Fear Feature by spending the indicated number of Fear."

**Today: automated.** Adversaries: `convex/lib/adversaryActions.ts` (`featureFear`, through `upfrontFear` and
`featureFearCost`, `convex/lib/adversaryFeatures.ts`). Environments: `convex/environmentActions.ts` `spendFear`
(FEAR_EMPTY when the pool is short).

**Modes (F4 and F5 alike):** Book · Manual. Manual uses the Experience or the feature without taking Fear and without
the confirm step or the refusal. The action's GM-only log line says "Spend 1 Fear by hand". This matches F3 Manual,
where the tracker warns and the GM spends by hand.

**Q6. F4 and F5 Manual (one answer for both).**
- **(a) As above: no Fear taken and no refusal. The action's GM line reminds the GM to spend it.**
- (b) Fear is still taken when the pool has it. Manual only removes the refusal at 0 Fear.
- (c) Keep F4 and F5 read-only (the GM already confirms each spend).

---

## 3. Damage

### D7 `hordes`: "Hordes"

> CB p.199: "Horde (X) - Passive: When the Horde has marked half or more of their HP, their standard attack deals X
> damage instead." (Also CB p.195.)

**Today: automated.** `hordeHalved` (`src/lib/domain/encounters/damage.ts`) and `standardAttackDamage`
(`src/lib/domain/adversary-actions/attack.ts`, about line 260) swap in the Horde damage. `hordeDamage` is in
`src/lib/domain/adversaries/index.ts`.

**Modes:** Book · Manual. Manual keeps the full standard damage, and the GM gets "Horde at half HP: it deals 1d4+1
instead?". This matches D2 Manual.

**Q7. D7.**
- **(a) Book · Manual, as above.**
- (b) Keep D7 read-only. Horde is stat-block content, which part B (editing adversary copies) already covers.

---

## 4. Conditions

### C4 `unconscious`: "Unconscious"

> CB p.106 (Avoid Death): "Your character can't move or act while unconscious, they can't be targeted by an attack, and
> they return to consciousness when an ally clears 1 or more of their marked Hit Points or when the party finishes a
> long rest."

**Today: partly automated.**
- Can't act: done. `loadCharacter` (`convex/lib/characterSheet.ts`, about line 305) refuses with
  CHARACTER_UNAVAILABLE, and the dice box, features panel and Tag Team picker hide the character.
- Wakes on a long rest: done (`restedSheet`, `src/lib/domain/rest/index.ts` line 272).
- Wakes when an ally clears HP: done, but on **any** HP clear, not only an ally's (`applyResourceDelta`,
  `src/lib/domain/characters/index.ts` line 192). An unconscious PC can't act, so in practice it is an ally or the GM.
- **Can't be targeted by an attack: not done.** I found no check in the adversary attack paths
  (`convex/lib/adversaryActions.ts`, `src/lib/domain/adversary-actions/`).

**Modes:** Book · Manual. Manual shows the badge only: no refusal, no automatic waking. The GM gets "Mira had a Hit
Point cleared: wake her?" and "Long rest: wake Mira?".

**Q8. C4.**
- **(a) Book · Manual. Book also starts refusing adversary attacks on an unconscious PC, which fills the missing
  part.**
- (b) Book · Manual, and Book keeps today's gap: attacks on an unconscious PC still go through.
- (c) Keep C4 read-only.

---

## 5. Rests & downtime

### T1 `twoDowntimeMoves`: "Two moves per rest"

> CB p.105: "Each player can swap any domain cards in their loadout for cards in their vault, then choose two of the
> following moves (or choose the same move twice)."

**Today: automated.** `MOVES_PER_REST = 2` (`src/lib/domain/rest/moves.ts`). `validateChoice`
(`src/lib/domain/rest/index.ts` line 46) refuses anything but two moves, plus the extra moves from features. Server:
`convex/rests.ts`. UI: `src/components/party/rest/picker.tsx`.

**Modes:** Book · *Moves per rest: N* (**not in the books**; N set in the row, 1–4, default 2) · Manual. Manual
accepts any number of moves from 0 to 4, and the GM gets "Mira picked 3 moves".

**Q9. T1 modes.**
- **(a) Book · Manual only. The number is the book's 2.**
- (b) Book · Moves per rest N (not in the books) · Manual.
- (c) Keep T1 read-only.

### T3 `downtimeMoveEffects`: "What each move does"

> CB p.105: "Tend to Wounds: … clear a number of Hit Points equal to 1d4 + your tier. … Clear Stress: … clear a number
> of Stress equal to 1d4 + your tier. Repair Armor: … clear a number of Armor Slots equal to 1d4 + your tier. … Prepare:
> … gain a Hope. If you choose to Prepare with one or more members of your party, you each gain 2 Hope." Long rest:
> "Tend to All Wounds … clear all Hit Points", "Clear All Stress", "Repair All Armor", "Work on a Project".

**Today: automated.** `applyMoves` (`src/lib/domain/rest/index.ts` line 160) rolls the d4s and applies every move,
including ally targets and Prepare together. Called by `convex/rests.ts` when the rest finishes.

**Modes:** Book · Manual. Manual records each PC's picks and rolls nothing. The rest summary and the GM's note list
them ("Mira: Tend to Wounds on Theo, Prepare"), and players roll in the dice box and mark their sheets. The other rest
rules still apply in Manual: Fear from rests (F2), the frame moves (W4–W7), the "until your next rest" effects ending
(T5) and the short-rest count (T2).

**Q10. T3 Manual.**
- **(a) As above: nothing is rolled or applied, and every pick is listed for the GM.**
- (b) The app rolls the dice and shows the numbers, but applies nothing.
- (c) Keep T3 read-only.

---

## 6. Death

### X3 `scars`: "Scars"

> CB p.106: "If you choose to avoid death, you might take a scar. If you do, cross out one of your Hope slots. You can't
> use this slot anymore. … Scars are permanent, but can be healed at the GM's discretion … If you ever cross out your
> last Hope slot, it's time to end your character's journey."
> CB p.182: "If the character only has one Hope slot remaining when they make this move and they gain a scar, the
> player must retire the character."

**Today: automated.** `avoidDeath` (`src/lib/domain/death/index.ts`) adds the scar. `hopeMax(scars)`
(`src/lib/domain/characters/index.ts` line 30) crosses out a slot. At session end, `convex/sessions.ts` (line 179)
lists the PCs whose last Hope slot is scarred. In Age of Umbra, a PC who loses the last slot succumbs instead of
retiring (CB p.288); that is frame content and not part of this switch.

**Modes:** Book · Manual. Manual adds no scar by itself: when the Hope Die says "scar", the GM gets "Mira gains a
scar: cross out a Hope slot?" and adds it on the sheet. No retirement list at session end. When X2 is Manual, the GM
already sets scars by hand, so X3 Manual changes nothing there.

**Q11. X3.**
- **(a) Book · Manual, as above.**
- (b) Book · Manual, where Manual still adds the scar but drops the session-end retirement list only.
- (c) Keep X3 read-only.

---

## 7. Range

### M4 `outOfRange`: "Out-of-range targets"

> CB p.103: "Out of Range: Anything beyond a character's Very Far range is Out of Range and usually can't be targeted."

**Today: automated, as a campaign setting outside House rules.** Campaign settings > At the table > "Out-of-range
attack: Ask the GM / Refuse" (`outOfRange` in `src/lib/config/campaign-settings.ts`, default `ask`, stored with the
campaign's settings, validator in `convex/lib/validators/campaigns.ts`). It is read in `convex/combatActions.ts`,
`convex/lib/combatActions.ts`, `convex/combatCards.ts`, `convex/combatFeatures.ts`, `convex/featurePrompts.ts`,
`convex/lib/cardRunner.ts` and `convex/combatRequests*.ts`. Defined Ranges off (ODR) skips the check completely.

**Proposed modes:** *Ask the GM* (Book: the book says "usually") · *Refuse* (Book, printed: "can't be targeted") ·
Manual. Manual lets the attack go through and gives the GM "Mira attacked Theo out of range". Either way, the House
rules row and the table setting must not both exist.

**Q12. M4.**
- **(a) Move the setting into House rules as this switch. Copy each campaign's current choice with a batched migration
  (widen → migrate → narrow), then remove it from At the table. Add Manual.**
- (b) Leave the setting where it is. The House rules row stays read-only and says "Set in At the table".
- (c) Move it without Manual: Ask / Refuse only.

---

## 8. Level-up

### L3 `domainCardLevels`: "Domain card levels"

> CB p.111: "Finally, take a new domain deck card at your level or lower … Moving forward, whenever you get to choose
> domain cards, you can choose from cards that match your additional domain at half your current level (rounded up)."

**Today: automated.** `cardTakeProblem` / `cardProblem` in `src/lib/domain/level-up/index.ts` (multiclass half level at
line 174) refuse a card above reach. They are used by `validateLevelUp` (`convex/levelUp.ts`), the Domain Deck's
`takeCard` (`convex/characters.ts` line 795) and character creation (`convex/characters.ts` line 165, level-1 cards
only).

**Modes:** Book · Manual. In Manual, the pickers also show higher-level cards, marked "Above level". Taking one is
allowed, and the GM gets "Mira took Blade Dance (level 4) at level 2".

**Q13. L3.**
- **(a) Book · Manual, as above, for level-up and the Domain Deck. Character creation keeps level-1 cards in both
  modes.**
- (b) As (a), and character creation follows Manual too.
- (c) Keep L3 read-only (the GM can already edit a sheet).

---

## 9. Frame rules

### W3 `doomTrack`: "Doom Track" (Journey to Horizon only)

> HF p.177: "At the end of each session, mark a box in the party's tier or below. You can't mark a nested box until you
> mark the box it's nested under." Tip: "The Doom Track is built for a campaign that lasts 30–40 sessions. If you want
> your campaign to be shorter or longer, you'll want to adjust how often it's marked."

**Today: partly automated.** The session-end reminder ("mark a Doom Track box in tier N or below") is in
`convex/sessions.ts` (`doomTier`, line 192). Marking a box enforces the tier and nesting rules
(`src/lib/frames/trackers/horizon.ts`, `convex/trackers/horizon.ts`). Of the four tier rules
(`src/lib/frames/doom-track.ts`):
- Tier 2 (a region d20 of 1 counts as two 1s) is automated (`tierRuleActive` in `convex/trackers/horizon.ts`
  line 302).
- Tier 4 (marking a box gains Fear) is automated (`fearForMark`).
- **Tier 1 (after 5 boxes, the long-rest Fear roll is rolled twice and the higher result kept) is not automated.**
- **Tier 3 (after 5 boxes, adversaries gain Dark-Hearted: "Spend a Fear to give the adversary advantage on its next
  roll") is not automated.**

Both are only shown as text.

**Modes:** Book · *Every N sessions* (printed in the HF p.177 tip, but the book gives no number: N set in the row, 1–4,
default 1) · Manual. Manual drops the session-end reminder and the Fear from Tier 4 marks; the GM marks boxes and spends
Fear by hand.

**Q14. W3.**
- **(a) Book · Every N sessions · Manual. Book also automates Tier 1 (F2 rolls the long-rest d4 twice and keeps the
  higher) and Tier 3 (Dark-Hearted offered on every adversary roll for 1 Fear).**
- (b) The same modes, and Tiers 1 and 3 stay text only (their own bead later).
- (c) Keep W3 read-only.

---

## 10. Rules that should stay read-only

These rules either define what other rules read, or are already a choice somewhere else. A Manual mode here would
either break the app or switch off nothing.

| Rule | Book | Today | Why read-only |
|---|---|---|---|
| R1 `rollOutcome` Who won the roll | CB p.90: "When you roll your Duality Dice and the Fear Die rolls higher than the Hope Die, you roll with Fear" (and the reverse for Hope) | `src/lib/domain/duality.ts` | Every other roll rule reads it |
| R4 `reactionRolls` Reaction rolls give nothing | CB p.99: "they don't generate Hope, Fear, or additional GM moves. Additionally, other characters can't help you on a reaction roll" | `dualityEffects`, `rollDuality` (`src/lib/domain/dice/index.ts`) | A definition: Manual would mean "reaction rolls give Hope", which is not a rule |
| R5 `advantage` Advantage and disadvantage | CB p.100: "Advantage and disadvantage always cancel each other out" | `advantagePlan` (`src/lib/domain/dice/index.ts`) | Dice math; the roller already picks the counts |
| R9 `hopeCap` Hope cap | CB p.90: "you can only hold a maximum of 6 Hope at a time" | `BASE_HOPE_MAX`, `hopeMax` (`src/lib/domain/characters/index.ts`) | A sheet limit. With no cap the Hope track has no end. A number (*not in the books*) is possible (Q16 c) |
| R11 `adversaryAttackRoll` Adversary attack roll | CB p.160: "You make your attack roll with a d20"; CB p.148: "Whenever you roll a 20 on the d20, your roll automatically succeeds" | `src/lib/domain/adversary-actions/attack.ts` | The GM's attack itself; the GM already chooses advantage and modifiers |
| F1 `fearCap` Fear cap | CB p.154: "You can hold up to a maximum of 12 Fear." | `MAX_FEAR` (`src/lib/domain/fear/index.ts`, `convex/lib/fear.ts`) | As R9; a number is possible (Q16 c) |
| D1 `damageThresholds` Damage to Hit Points | CB p.91: "Severe damage is equal to or above your Severe threshold; you mark 3 HP …" | `damageSeverity` (`src/lib/domain/encounters/damage.ts`, `src/lib/domain/characters/index.ts`) | Every damage rule reads it; Massive Damage is the switch |
| D3 `directDamage` Direct damage | CB p.99: "Direct damage is physical or magic damage that Armor Slots can't be used to reduce." | `src/lib/domain/adversary-actions/severity.ts` (line 201) | A damage type, set by content; A1 already makes armor Manual |
| A2 `armorThresholds` Thresholds from armor + level | CB p.111: "you always add their current level to their damage thresholds" | `damageThresholds` (`src/lib/domain/characters/index.ts` line 54) | A sheet number |
| A3 `unarmored` Unarmored | CB p.114: "their Major threshold is equal to their level, and their Severe threshold is equal to twice their level" | same | A sheet number |
| C3 `conditionsDontStack` Conditions don't stack | CB p.102: "the same condition can't be stacked—applied more than once—on one target" | conditions are a set (`convex/characters.ts`, `convex/encounterTracking.ts`) | Nothing to switch off |
| T5 `restRefreshes` Rest refreshes features | CB p.105: "Any effects that last until your next rest end when your character finishes either a long or a short rest." | `src/lib/domain/characters/expiry.ts`, `convex/rests.ts` | Manual would leave stale effects on every sheet |
| S3 `adversarySpotlightLimit` One spotlight per adversary per GM turn | CB p.153: "you can't typically spotlight the same adversary more than once during your turn"; CB p.195 Relentless (X) | `src/lib/domain/encounters/spotlight.ts` (tracker card warns); `spotlightCost` (`src/lib/domain/adversary-actions/features.ts`) | Already only a warning; F3 is the Fear switch |
| L1 `levelAchievements` Achievements at 2, 5, 8 | CB p.109: "At level 2, you gain an additional Experience … +2 … a permanent +1 bonus to your Proficiency" | `ACHIEVEMENT_LEVELS` (`src/lib/domain/level-up/index.ts`) | Character build; the GM edits the sheet for exceptions |
| L2 `levelUpPicks` Two picks per level | CB p.110: "You can choose any two options with unmarked slots." | `OPTION_RULES` (`src/lib/domain/level-up/index.ts`) | As L1 |
| K2 `dynamicCountdowns` Dynamic countdowns | CB p.162: "Unlike standard countdowns, this doesn't tick down every time a player rolls—instead, it's influenced by the outcome"; table CB p.163 | `rollTicks`, `DYNAMIC_ADVANCEMENT` (`src/lib/domain/countdowns/advanced.ts`) | Already the GM's choice per countdown; K1 switches the ticking |
| K3 `chases` Chases | CB p.163: "When the chase begins, set two countdowns" | `chase*` (`src/lib/domain/countdowns/advanced.ts`), `convex/countdowns.ts` | Already a choice per countdown; K1 covers ticking |
| E1 `battlePoints` Battle Points budget | CB p.197: "( 3 × the number of PCs in combat ) + 2" | `src/lib/domain/encounters/budget.ts` | A calculator that never blocks |
| W8 `motherboardIkonis` Ikonis and quantum | CB p.301: "Characters don't have access to Daggerheart's normal selection of primary and secondary weapons"; CB p.302: "gold is not used as a currency" | `src/lib/equipment-rules.ts`, `src/lib/domain/motherboard/index.ts` | The frame is built on it |

**Q15. (not a rule question)** S3's warning shows only on the encounter tracker card
(`src/components/adversaries/tracker/instance-card.tsx`). The combat map's stat block treats an adversary that already
acted this GM turn as still spotlit, so it is never counted twice (`spotlightFearFor`,
`convex/lib/adversaryFeatures.ts` line 386). Is that fine?
- **(a) Yes, leave it.**
- (b) File a bead: the map's stat block shows the same "Spotlight 2/1" warning when the GM spotlights an adversary
  again in a new GM move.

**Q16. The 19 read-only rows.**
- **(a) Keep all 19 as read-only rows with their page, as in waves 1–2.**
- (b) As (a), but drop C3, K2 and K3 from House rules: they switch nothing and only lengthen the list. Their ids stay
  in the registry code, hidden, because stored ids are never removed.
- (c) As (a), plus a number in the row for R9 (Hope cap, default 6) and F1 (Fear cap, default 12), marked *not in the
  books*.

---

## Build plan (after the answers)

As in waves 1–2, one foundation tracer first, because every rule adds a field to the same two files. The recommended
answers are assumed; a different answer only changes a tracer's acceptance. Each rule's id goes into `WIRED_RULES`
when its tracer merges (orchestrator).

| Wave | Tracer | Rules | Main files it owns | Waits for |
|---|---|---|---|---|
| 3.0 | **W3S0** foundation | the 15 switches (modes, params: none on the recommended answers) | `src/lib/rules/registry.ts`, `convex/lib/validators/ruleModes.ts`, `tests/unit/rules/registry.test.ts` (counts 61 / 42 / 19 / 10), `docs/data-model.md`, `docs/tasks/TASK-RULES-W3S0.md`. If Q12 (a): widen `ruleModes.outOfRange` and add the migration (`convex/migrations/*`) that copies `settings.outOfRange` | Q1–Q14 (the literals) |
| 3.1 | **WR** roll costs | R2, R6, R7, R8, R10 | `src/lib/domain/dice/index.ts` (`dualityEffects`, `experienceBonus`, `rollDamage` take a mode), `convex/lib/rolls.ts` (`resolveDuality` returns R2 next to R3, so `convex/lib/combatActions.ts` needs no new reads), `convex/rolls.ts` (Tag Team), `convex/lib/cardRunner.ts`, `src/lib/domain/card-effects/run.ts`, `src/lib/domain/adversary-actions/attack.ts`, `convex/lib/adversaryHits.ts`, `convex/lib/combatActions.ts` (R7 helpers on attacks), `src/components/party/dice/**` (helper picker), the attack panel's help field | W3S0 |
| 3.1 | **WD** rests & unconscious | T1, T3, C4 (sheet side) | `src/lib/domain/rest/index.ts`, `src/lib/domain/rest/moves.ts`, `convex/rests.ts`, `src/components/party/rest/**`, `src/lib/domain/characters/index.ts` (C4 wake), `convex/lib/characterSheet.ts` (C4 refusal) | W3S0 |
| 3.1 | **WS** sessions, scars & level-up | X3, W3, L3 | `src/lib/domain/death/index.ts`, `convex/deathMoves.ts`, `convex/sessions.ts`, `src/lib/frames/trackers/horizon.ts`, `convex/trackers/horizon.ts`, the session-end UI, `src/lib/domain/level-up/index.ts`, `convex/levelUp.ts`, `convex/characters.ts` (`takeCard`), the level-up and Domain Deck pickers. W3 Tier 1 (Q14 a) needs `convex/rests.ts`: that one line goes to WD, or W3 Tier 1 waits for WD | W3S0 |
| 3.2 | **WF** GM Fear costs, Hordes, out of range | F4, F5, D7, M4, plus C4's "can't be targeted" (Q8 a) and W3 Tier 3 (Q14 a) | `convex/lib/adversaryActions.ts`, `convex/adversaryActions.ts`, `convex/environmentActions.ts`, `convex/lib/adversaryFeatures.ts`, `src/lib/domain/adversary-actions/attack.ts` (Horde damage), `src/lib/domain/encounters/damage.ts`, `convex/lib/combatActions.ts` + `convex/combatActions.ts` + `convex/combatCards.ts` + `convex/combatFeatures.ts` + `convex/featurePrompts.ts` + `convex/combatRequests*.ts` (M4 reads `ruleMode(campaign, "outOfRange")`), `src/lib/config/campaign-settings.ts` + the At the table section (M4 narrow, once the migration has run), the stat block's Fear confirm | WR (`attack.ts`, `cardRunner.ts`, `combatActions.ts`), WD (C4), and the M4 migration run on dev |
| 3.3 | **W3Z** close | — | e2e for the new Manual notes, `docs/rules-index.md`, `docs/game-interpretation.md`, the `TASK-RULES-W*` docs moved in | WF |

Notes for the orchestrator:

- `convex/lib/combatActions.ts` is still the hot file: WR owns it in 3.1 and WF in 3.2. Nothing else in wave 3 touches
  it.
- WR is the largest tracer (five rules, plus a new helper picker for R7 Q3 a). If it runs long, split R7 into its own
  tracer in 3.2, after WF, because both own `combatActions.ts`.
- M4 follows widen → migrate → narrow. W3S0 widens and adds the migration. The orchestrator runs it on dev. WF switches
  the readers. Removing the old field from At the table (narrow) waits until the migration has run, like RD1 → RD2.
- If Q16 (c): R9 and F1 get a `param` in W3S0. The readers are `hopeMax` (WD's `characters/index.ts`) and `MAX_FEAR`
  (`convex/lib/fear.ts`, `src/lib/domain/fear/index.ts`, five UI files), which needs a small tracer of its own in 3.2.

---

## User answers (2026-11-09), binding for wave 3

- **Q1 R2:** (a). Note from the user: in Book, a critical gives +1 Hope and clears 1 Stress *in total*; it does not count as "with Hope" (+1) and then add a second Hope. `dualityEffects` already does this (critical → hope 1, clearStress 1); keep it and add a test that pins it. Manual = (a).
- **Q2 R6:** (a) Manual adds the modifier, takes no Hope, GM note.
- **Q3 R7:** (a) the roller ticks the helping PCs (dice box and attack panel); 1 Hope from each, refuse if one has none, feed line per helper, undo refunds. Manual = today's counter + GM note.
- **Q4 R8:** (a) Book · No session limit (not in the books) · Manual.
- **Q5 R10:** (a) Book · Manual, PCs and adversaries.
- **Q6 F4/F5:** (a) Manual: no Fear taken, no refusal, GM line "Spend 1 Fear by hand".
- **Q7 D7:** (a) Book · Manual.
- **Q8 C4:** (a) Book · Manual, and Book now refuses adversary attacks on an unconscious PC.
- **Q9 T1:** (a) Book · Manual only (book's 2).
- **Q10 T3:** (a) Manual lists picks, applies nothing.
- **Q11 X3:** (a) Book · Manual.
- **Q12 M4:** (a) move the out-of-range setting into House rules (widen → batched migration → narrow), modes Ask / Refuse / Manual, remove it from At the table.
- **Q13 L3:** (a) Book · Manual for level-up and Domain Deck; creation keeps level-1 cards.
- **Q14 W3:** (a) Book · Every N sessions · Manual, and Book automates Tier 1 and Tier 3.
- **Q15 S3:** (b) the map's stat block shows the same "Spotlight 2/1" warning.
- **Q16:** (a) keep all 19 read-only rows.
