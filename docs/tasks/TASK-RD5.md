# TASK-RD5: Sheet redesign leftovers (items 1, 2, 3, 8)

Plan `.omc/plans/ready-batch-1211.yaml`, tracer RD5; bead dcm-bxp.40. Item 10 (paper-look restyle of the dashboard and
roster pieces) stays open for a design decision; items 4, 5, 6, 7 and 9 were done by N2 (9972ad1).

## Item 1: dice pills and Roll options

`src/components/party/dice/dice-box.tsx`:

- The action pill's accessible name is "Roll Hope & Fear", the damage pill's "Roll damage" (before, both were "Roll",
  with the rest `aria-hidden`). The ⚔ stays `aria-hidden`. The pills keep the dice box's own style (`Pill` variants
  `roll` / `solid`, user decision: the sheet keeps its own buttons).
- "Roll options" (`details.dc-opts`) starts closed.
- A Tag Team Roll waiting for this character's pick (`rolls.pendingChoices.tagTeam`) opens Roll options, so the
  partner sees "Use X's roll" without hunting for it (an effect sets `details.open = true` on the DOM node when a new
  pending entry arrives; it never closes it, so the "counts for both" line stays in view after the pick). Before RD5
  the options were always open, so this keeps that case as it was.

## Item 2: Downtime reference, frame and class moves

`src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/downtime.tsx`, as the user answered on 2026-10-30
(bead notes): each entry quotes the book's move text with the page, and shows only in that frame's campaigns / for
characters who have the move. Text from the books (`.reference-private/text`, read only):

- Make a Feast (Beast Feast, CB 278): "When they choose this move, the PCs can contribute any ingredients they're
  carrying to the party's collective meal and gain the benefits of the resulting feast."
- Keep Watch (The Age of Umbra, CB 289): "Describe how you stay vigilant against what lurks beyond your camp. When the GM
  makes a Lurking Darkness roll at the end of downtime, you roll your Hope Die and choose whether to replace their roll
  with yours. If multiple players choose this move, you can take the highest die roll."
- Tribute (Warlock, Favor, HF 14): "You can use a downtime move to show tribute to your patron. Describe how and gain
  Favor equal to your Spellcast trait."
- Halt lycanthropy (Dark Heart of Andaluria, transformations on, HF 153): the Lycanthropy Countdown (6) "ticks down
  each time the PC takes a rest without using a downtime move to halt their lycanthropy's progression. When it
  triggers, the PC gains the Werewolf transformation." (The book gives the move no text of its own; this is the only
  passage that names it.)

Who sees them: the same rule as the server's `restMovesFor` (`frameRestMoves` with the campaign's frame, resolved
options from `useCampaign()`, and Warlock = class or multiclass `warlock` while Hope & Fear content is on). Halt
lycanthropy is listed for every PC of an Andaluria campaign with transformations on, as the picker offers it (whether
a PC carries the countdown is not checked, TASK-D5-TI-b). The entries sit under a third heading, "SHORT OR LONG REST",
after the board's two blocks (they are offered on either rest), and a pick from the open rest highlights them as the
core entries are.

## Item 3: TASK-SR-S0.md

The two mentions of the removed "Advancements" button (the button list and the header-wrap note) are gone.

## Item 8: the vault starts stacked

`sections/domains.tsx`: `vaultOpen` starts `false`; the deck ("Open vault, N cards") spreads it. Moving a card to the
vault still spreads it. Read-only viewers still see the vault spread (unchanged).

## Tests

- `tests/unit/dice-ui.test.tsx`: the pills by their names, Roll options closed; a pending Tag Team opens it; the damage
  roll helper clicks "Roll damage".
- `tests/unit/downtime-reference.test.tsx` (new): the four entries with their pages and the pick highlight; none
  without extra moves; Beast Feast / Age of Umbra / Andaluria (transformations off and on) / Warlock (class,
  multiclass, Hope & Fear off) each list only their move.
- `tests/unit/domains-exhausted.test.tsx`, `sheet-render.test.ts`, `domain-deck-level-up.test.ts`: open the vault with
  the deck before reading "Vault cards".
- e2e: the dice-box pill names in `a11y-party`, `class-features`, `class-features-hf`, `combat-actions-a11y`,
  `dice-3d`, `dice`, `dice-followups`, `live-party`, `session-features-dice`, `session-features-flow`, visual `S5`;
  Roll options opened before its contents in `class-features` (Rally Die), `dice-followups` (Waxing Moon),
  `session-features-dice` / `-flow` (Slayer, Tide, Tag Team), visual `SF-F2`; the vault spread by the deck in
  `sheet-cards`, visual `SC1`; visual `S12` no longer gathers a vault that starts gathered.
