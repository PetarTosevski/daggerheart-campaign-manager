# TASK-BS2: backstory assistant, server extras

Plan `.omc/plans/backstory-assistant.yaml`, tracer BS2 (dcm-m7zp), on top of
`docs/tasks/TASK-BS1-BACKSTORY-SERVER.md`. Server only; the screens are BS3's.

- A player saves a summary of their own ideas as a page of their journal.
- The GM and co-GMs read and dismiss the checker's flags.
- The GM can turn the check against their private notes off, per campaign.
- The app owner sets the daily messages per person.

## Functions for the web

With the feature `backstory` off, `count` answers 0 and the other `backstorySummary` and `backstoryFlags` functions
throw `FEATURE_OFF`. The `adminBackstory` functions work either way.

| Function | Kind | Args | Returns |
| --- | --- | --- | --- |
| `backstorySummary.request` | mutation, the conversation's player | `campaignId`, `conversationId` | null |
| `backstorySummary.status` | query, the conversation's player | `campaignId`, `conversationId` | null, or `{ status, at, pageId?, errorCode? }` |
| `backstoryFlags.list` | query, GM and co-GMs | `campaignId` | up to 50 of `{ _id, userId, playerName, conversationId, sharedWithGm, text, createdAt }`, newest first |
| `backstoryFlags.count` | query, GM and co-GMs | `campaignId` | open flags, up to 100 (show 100 as "100+") |
| `backstoryFlags.dismiss` | mutation, GM and co-GMs | `campaignId`, `flagId` | null |
| `campaignSettings.set` | mutation, GM and co-GMs | `campaignId`, `change: { key: "backstorySecrets", value: boolean }` | null |
| `adminBackstory.settings` | query, app owner | | `{ dailyMessages, defaultDailyMessages }` |
| `adminBackstory.setDailyLimit` | mutation, app owner | `dailyMessages` | null |

Errors:

- `request`: `BACKSTORY_NOT_FOUND`, `BACKSTORY_UNAVAILABLE`, `BACKSTORY_BUSY` (a reply or a summary is on its way in
  this campaign), `BACKSTORY_NO_IDEAS` (no message from the player yet), `NOTE_PAGE_LIMIT`, `NOTE_JOURNAL_FULL`,
  `BACKSTORY_DAILY_LIMIT`, `LOREKEEPER_CAP_DEPLOYMENT`, `RATE_LIMITED`.
- `status`: `BACKSTORY_NOT_FOUND`, also for the GM of a shared conversation. Call it only when `mine` is true.
- `status.errorCode`: `BACKSTORY_FAILED`, `BACKSTORY_REFUSED`, `BACKSTORY_TIMEOUT`, `BACKSTORY_UNAVAILABLE`,
  `BACKSTORY_NO_IDEAS`, `NOTE_PAGE_LIMIT`, `NOTE_JOURNAL_FULL`.
- `dismiss`: `NOT_FOUND`. `setDailyLimit`: `INVALID` outside whole numbers from 1 to 500 (`BACKSTORY_DAILY_RANGE` in
  `src/lib/admin/config.ts`).

The current value of the switch is `settings.backstorySecrets` of `campaigns.get`, like every table setting (default
true). Players receive it too.

## The summary

- `request` sets `backstoryConversations.summary` to pending and schedules one model call (Sonnet, low effort). It
  counts as one daily message and one `backstoryAsk`, and books and settles its cost as a reply does.
- The call reads the safe context and the conversation: up to 120,000 characters, assistant messages cut at 1,200. It
  is told to list only what the player said or clearly accepted. It never reads the secret context or a flag, and the
  checker is not called. `tests/convex/backstory-summary.test.ts` proves it with canary strings.
- `finish` writes the page, its entries and the state in one mutation: a collection page "Backstory: <title>" in the
  player's current journal, with the journal's default visibility (a player's: the GM can read it), one note per line,
  at most 500 characters each. Markdown and codex mention tokens are taken out.
- Every request makes a new page. `status` leaves out `pageId` when the page is torn out or gone.
- A run that dies is ended after 5 minutes as `BACKSTORY_TIMEOUT` and its booking is given back.
- While a summary is on its way, `backstory.ask` and `backstory.start` are not refused: they do not look at it.

## The switch and the limit

- `secretsCheckOn` reads `backstorySecrets`. Off: no checker call, no secret read, no new flag. Older flags stay.
- `dailyLimit` reads `appConfig.backstory.dailyMessages`, else 40. A change is logged in Recent changes as
  `lorekeeper.set` with field `backstoryDaily`.

## Not done here

- Flags are never expired. A dismissed flag stays in the table until the campaign or the account goes; deleting old
  ones needs a job in `convex/crons.ts`.
- `src/components/admin/overview/text.ts` shows the limit's change as "changed a Lorekeeper setting to 25" until
  `lorekeeperChange` gets a case for `backstoryDaily`.
