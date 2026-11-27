# TASK-RB18: Phone level-up domain-card step

Status: Review. Plan: `.omc/plans/ready-batch-1126.yaml`, tracer RB18. Bead: dcm-znjd (found by RB3).

## Problem

The phone level-up's Domain card step (`apps/mobile/src/features/sheet/level-up/ribbon.tsx`) offered one button,
"Take Get Back Up", whatever the character's class, level or domains. It did not list the cards the character could take,
nor the cards of a multiclass domain picked this level, and an "Extra domain card" advancement had no way to choose its
card.

## What changed

A port of the website's Domain Deck in level-up mode
(`src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/domains.tsx`, `DomainDeck`); no new mechanics.

- `apps/mobile/src/features/sheet/level-up/deck.tsx` (new), `DomainCardStep`:
  - the cards are `cardsWithin(reach, newLevel, MAX_LEVEL, sources, mode)` from `src/lib/domain/level-up`, as the web:
    the character's class domains (card level up to the new level) and, when Multiclass is ticked with a domain chosen
    this level, that domain (up to half the new level, rounded up; CB 110); owned cards and sources the campaign does
    not use (Hope & Fear off) are left out;
  - sorted by level, then domain order (`deckDomains`), then name, with the web's domain filter (All / each domain);
  - each card shows name, level, domain, type, Recall Cost and the start of its text, with "Choose for level N"
    (label "Choose Whirlwind for level 5"); a chosen card shows "Chosen for level N" and "Undo choice";
  - choosing fills the level's card (`choice.cardId`) first, then an open "Extra domain card" advancement's card
    (its `targets`, within the tier's cap `DOMAIN_CARD_CAP`), as the web's `slotFor`; the hint reads "Level 5: choose 2
    domain cards below." / "every new domain card is chosen";
  - L3 Domain card levels, Manual: the cards above the Book reach are offered too, marked "Above level", as the web.
- `draft.tsx`: reads `domainCardLevels` from the same `ruleSettings.get` subscription (only while leveling; unloaded =
  Book), exposes it on the draft and passes it to `validateLevelUp`, as the web draft does.
- `ribbon.tsx`: the deck step renders `DomainCardStep`; `LevelUpRibbon` takes `hopeAndFear` (from `index.tsx`).

`levelUp.apply` is unchanged: the draft already sends `choice.cardId` and the picks' `targets`.

## Tests

`apps/mobile/test/features/sheet-levelup/level-up-deck.test.tsx` (a level 4 Warrior owning Get Back Up, leveling to 5):

- the step lists Blade and Bone cards up to level 5; Get Back Up (owned), level 6 cards and Codex cards are absent; the
  domain filter narrows the list;
- with Multiclass ticked into Wizard / Codex, Codex cards up to level 3 appear (Book of Ava, Sitil, Korvax), level 4+
  do not;
- choose, undo, choose another: `levelUp.apply` sends `cardId: "deadly-focus"`;
- with "Extra domain card" ticked, the second chosen card is that pick's target.

The three existing level-up suites now press "Choose Get Back Up for level N" instead of "Take Get Back Up".

## Not ported (open)

- The exchange (CB 110-111, `choice.trade`): the web starts it from a hand or vault card ("Exchange at level-up") and
  takes the new card in the deck; the phone level-up has no hand/vault controls for it, so the deck step offers no
  "Take in exchange".
- Card choices on gain (`cardChoiceAsks` / `choice.cardChoices`, the web's `setCardChoice`): the phone draft neither
  asks nor sends them (`levelUp.apply` then runs the card's on-choose steps with no options; not checked here).
- The web deck also shows locked cards face down ("Unlocks at level N"); the phone step lists only the cards the
  level can take.
- On-device check outstanding: the length of the list on a narrow phone (about 20 cards at level 5).
