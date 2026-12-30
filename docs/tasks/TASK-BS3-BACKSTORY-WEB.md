# TASK-BS3: backstory assistant, website

Plan `.omc/plans/backstory-assistant.yaml`, tracer BS3 (dcm-m7zp), on top of
`TASK-BS1-BACKSTORY-SERVER.md` and `TASK-BS2-BACKSTORY-EXTRAS.md`. Website only: the phone app has no Backstory screen.

## The page

`/campaigns/<id>/backstory` (`src/components/backstory/`), in the Lorekeeper page's look. All words are in `copy.ts`.

- **List**: the person's conversations, with rename and delete (delete asks first). GMs and co-GMs also see "Shared by
  players". Without a choice the person's latest conversation is open; working in it pins it.
- **New conversation** calls `backstory.start` without a message, so the assistant asks first. Nothing starts by itself.
- **Chat**: newest at the bottom, streamed, older messages on request, Stop, Try again on a failed reply. Enter sends,
  Shift+Enter breaks the line. The character count shows from 1,350 of 1,500. Replies are plain text.
- **Limits**: "N messages left today" (UTC day; the app owner has none). Not set up, no messages left and budget
  reached each say so and disable sending.
- **Share with the GM**: off by default. The campaign's creator has no switch, only "Only you can read this
  conversation.": there is no GM to share with.
- **Disclosure**: players always see by the message box that the GM is told about a clash. It is hidden from GMs and
  while the campaign's `backstorySecrets` is off.
- **Save summary**: pending, then "Saved to your journal" with a link to the page, or the reason it failed. The hint says
  who can read the page.
- **A shared conversation, for the GM**: read only. No message box, summary or switch.
- **Clashes with your notes** (GM and co-GMs): player, date, text, Dismiss. "Open conversation" only when it is shared.
- The app owner's read-only view of a campaign writes nothing.

On phones the list and the options fold, and the page may be taller than one screen so the
messages keep room; a conversation opens scrolled to its end.

## Ways in

- Campaign bar: "Backstory" after "Lorekeeper", for everyone. GMs see the number of open clashes (100 shows as "100+").
- "Need help planning a backstory?" on the wizard's Background step and, for the character's owner, in the sheet's
  background questions. It opens a new tab, so a half-made character stays open.
- With the feature `backstory` off, the bar entry, links and settings row are gone and the page says it is switched off.
- Phone app: `apps/mobile/src/shell/sections.ts` places the section as `"none"`, so it is not listed there.

## Settings

- Campaign settings, Lorekeeper: "Backstory: check ideas against my private notes" (`backstorySecrets`).
- App admin, Lorekeeper: "Backstory messages per person per day", 1 to 500.

## Tests

- `tests/unit/backstory-web/` (page, links, navigation, settings; `fake-convex.ts` applies the optimistic updates) and
  `tests/unit/campaign-sections.test.ts`.
- `tests/e2e/backstory.spec.ts`, with the fake model: from the wizard to a shared conversation, a clash only the GM
  sees, a saved summary, axe and touch targets at 390 px, and the campaign switch, rename and delete. Screenshots go to
  `test-results/visual/BS3/`.

## Known

- Clashes stay in the GM's list after the player deletes the conversation (server behaviour).
