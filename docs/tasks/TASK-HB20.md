# TASK-HB20: Photo import and the Lorekeeper know the campaign's homebrew

Status: Review. Plan: `.omc/plans/homebrew.yaml`, tracer HB20, bead dcm-jh6d.73. Branch `hb20-import-lorekeeper` from
master.

## Goal

A sheet photo that names homebrew is matched to the campaign's entries, and the Lorekeeper answers with the campaign's
version of a card, feature or item and says it is homebrew.

## Photo import

- `src/lib/import/homebrew.ts` (pure, website, phone and server): `importWeapons`, `importArmor`, `importCards` list what
  the campaign offers (a live replacing copy under the book's id, live beside / new entries under `hb-<key>`, nothing
  archived); `matchEntry` finds the entry a name means; `importCard` refuses an archived card and a replacing copy's own
  `hb-` id; `importLabel` and `sameNameNote` are the review's words. `names.ts` holds the string distance (moved).
- **Matching**: a replacing copy answers to its own name and the book's. On a tie the book's entry wins, then a replacing
  copy, then a beside one; when either of the two is homebrew the field joins `uncertain`.
- `photoImport.read`: `readContext` hands the action the live cards, weapons and armor without effects. The request to
  Claude is unchanged, and so are the limits (`photoImport`, `claudeDailyLimit`).
- `photoImport.create`, `sheetFromImport`, `importProblem`, `importAdvancements`: an optional overlay as the last argument.
- **Review screens** (website and phone): homebrew is offered as "Name · Homebrew", with "(the book's X)" for a renamed
  replacing copy. An ambiguous field says that two entries share the name and to choose; the paper can't settle it. The
  phone asks for `homebrew.content` only while `campaigns.get` says `hasHomebrew`.

## Lorekeeper

- `buildContext(ctx, user, campaign, question)` returns `homebrew` (absent when empty): the entries the question names
  (whole words, a plural "s" allowed; a replacing copy also by the book's name), then those the asker's characters hold.
  The character line uses the campaign's names, marked "(homebrew)".
- `requestBody` adds the document "Campaign homebrew" (one block per entry), the document "Book versions of the homebrew
  entries", and a second system block, `HOMEBREW_RULES`. Without homebrew entries the body is what it was.
- A question that names a renamed copy also searches the books for the original's name.
- A homebrew quote is stored as a table quote without a ruling id, titled "Homebrew: <name>". The book versions carry no
  page, so a citation of them is dropped; the prose gives the text, and book excerpts are quoted as always.
- The internet pass sends no homebrew.

## Secrecy

What members already get: `homebrew.content` sends every member all cards, features and items of the campaign (archived
ones, ungiven features and effects included) and never adversaries. What the app *shows* is less: pickers list live
entries only, and a feature the GM made shows on its holder's sheet and on GM screens. The Lorekeeper follows what is
shown, not what is sent:

| Entry | Held by the asker | Named in the question |
|---|---|---|
| Live card, weapon, armor, loot | yes | yes (any member meets them in the deck, wizard, equipment and loot pickers) |
| Live feature that replaces a book feature | yes | yes (it is the campaign's version of a feature in every member's book) |
| Beside or new feature | yes | no |
| Archived entry | yes | no |
| Adversary | never | never |

The same table holds for the GM and co-GMs: a conversation is public to the campaign by default, so a GM's question must
not put into it what players have not seen. `context.ts` never touches the overlay's adversaries (structural test) and the
canary covers replacing, beside and archived ones for every role.

## Prompt safety

- Rules are fixed texts in `system`; no entry's text is ever part of them.
- Entries sit between `<homebrew_data>` and `</homebrew_data>`, each boundary a content block of its own. Every
  user-written string goes through `quoteData`: one line, no control or invisible characters, angle brackets and double
  quotes swapped for look-alikes, cut to its limit. So an entry can't write a boundary, a tag or a new line, or end its
  own quote.
- This bounds what an entry can do to the prompt's structure. That the model also ignores instructions inside a quote rests
  on `HOMEBREW_RULES` and was not tried against the real API.

## Caps and cost

`HOMEBREW_PROMPT_LIMITS`: 12 entries, 6,000 characters in all (book versions included), 4,000 per entry's text, 1,200 per
book version. Entries are whole or left out, named ones first. The entries and `HOMEBREW_RULES` take their room from the
last book excerpts (`MAX_CHARS`, 32,000), so a full pass carries no more text than before and the reservations of
`pricing.ts` stay valid. A question whose excerpts don't fill that room costs more: at the cap 6,000
characters of entries and about 1,300 of rules, an estimated $0.01 on Sonnet and $0.03 on the Opus retry (at the characters
per token that docs/lorekeeper.md's measured passes imply: about 2 on Sonnet, 1 on Opus).

## Tests

`tests/unit/homebrew/import.test.ts`, `import-review.test.ts`; `tests/convex/homebrew-import.test.ts`,
`homebrew-lorekeeper.test.ts` (visibility, caps, request body, injection, internet pass), `lorekeeper-context.test.ts`
(adversary canary, structural). Breaking the feature rule or the bracket swap by hand fails them.

## Out of owns

1. `src/lib/lorekeeper/answer-model.ts`: the chip of a homebrew quote reads "Table ruling" (its title says "Homebrew:
   <name>"); the patch makes the chip and the Copy text say "Homebrew".
2. `docs/lorekeeper.md` "Privacy": what a question sends now includes homebrew.
3. `apps/mobile/test/features/party-create/photo-import.test.tsx`: a test of the phone's review with homebrew.

The patches are in the hand-off report.

## Open questions

1. Should a GM's *private* conversation be able to name a feature nobody has yet? Now it can't (narrowest reading).
2. Loot on a photographed sheet stays plain inventory text, for the book's loot too: the draft has no `ref`.
3. The answer uses an entry's text and printed numbers, not its effect steps. A copy whose steps changed but whose text did
   not is answered from the text.
4. A follow-up ("and its range?") that names nothing carries only what the asker holds; the entry named before is known
   from the conversation's earlier answer.
