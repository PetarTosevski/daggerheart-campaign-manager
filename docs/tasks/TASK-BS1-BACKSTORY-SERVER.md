# TASK-BS1: backstory assistant, server core

Plan `.omc/plans/backstory-assistant.yaml`, tracer BS1 (dcm-m7zp). A chatbot that asks players questions so they design
their own backstory, offers suggestions, and helps it fit the campaign's world. It never writes the story for them.
Server only: the page is BS3's, the GM's flags, the settings and the summary are BS2's.

## The spoiler design

Every player message makes two model calls (`convex/backstoryRun.ts`):

1. **Checker.** Reads the GM's secrets, the safe context and the recent conversation, and answers JSON only:
   `{ "steer": <id or "none">, "flag": <text or null> }`.
2. **Talker.** Reads the safe context, the conversation and, for a steer, one fixed sentence. Its words are the reply.

| Context | Module | Holds |
| --- | --- | --- |
| Safe | `convex/lib/backstory/safeContext.ts` | Frame name, tagline, pitch, tome overview paragraphs; the creator's journal pages shared with everyone; codex entries marked known, name and player text only; the asker's own character, or their wizard draft; the other characters' name, class, subclass, ancestry, community |
| Secret | `convex/lib/backstory/secretContext.ts` | Tome incident, mechanics and key figures; the creator's journal pages not shared with everyone; unknown codex entries; GM notes of every entry |

What keeps a secret from the player:

- `safeContext.ts` does not import the secret module, and only `backstoryRun.ts` does.
- The checker's text stays inside the function `check` in `backstoryRun.ts`. It returns a steer id from the fixed list
  in `src/lib/backstory/steers.ts` and the cost. The flag goes straight to `backstoryFlags`.
- `parseChecker` turns an unknown id, a wrong shape or anything that is not JSON into "none". A failed or slow checker
  (over 30 seconds) is "none" too, and the talker still answers.
- The steer id is not stored. Titles come from the player's words. Error codes are fixed. Flags are never logged.
- Mentions in shared text become "(a codex entry)", because a mention carries the name of an entry that may be hidden.

`tests/convex/backstory-context.test.ts` proves it with canary strings and pins the module's imports and tables.

What remains: which of the ten steer sentences was chosen can depend on a secret. Each is a general question that would
suit any character ("A good next question could be about something or someone the character lost"), so it says nothing about the secret itself.

The checker is skipped for the opening turn (there is no player message), when nothing is secret, and when
`secretsCheckOn` is false.

## Public functions (`convex/backstory.ts`)

All are campaign wrappers with `need: "view"` and take `campaignId`. With the feature `backstory` off, `available` and
`access` answer false and the others throw `FEATURE_OFF`.

| Function | Other args | Returns |
| --- | --- | --- |
| `available` | | boolean |
| `access` | `day` (UTC "YYYY-MM-DD") | `{ available, canAsk, remaining, budgetReached }` |
| `listConversations` | | `{ mine, shared }`, 30 each, newest first; `shared` is empty for players |
| `getConversation` | `conversationId` | a conversation |
| `listMessages` | `conversationId`, `paginationOpts` | a page of messages, newest first |
| `start` | `message?`, `sharedWithGm?` | `{ conversationId, answerId }` |
| `ask` | `conversationId`, `message` | `{ conversationId, answerId }` |
| `stop` | `answerId` | null |
| `setSharedWithGm` | `conversationId`, `sharedWithGm` | null |
| `rename` | `conversationId`, `title` | null |
| `removeConversation` | `conversationId` | null |

- A conversation: `_id, title, userId, playerName, mine, sharedWithGm, messageCount, lastAt, createdAt`.
- A message: `_id, _creationTime, conversationId, role, status, text, errorCode?, createdAt, updatedAt`.
- Read by its player, and by the GM and co-GMs while `sharedWithGm` is on. Everyone else gets `BACKSTORY_NOT_FOUND`,
  the same as for a conversation that is gone. Only its player writes, stops, shares, renames and deletes.
- `start` without `message` stores only a pending reply: the assistant greets the player and asks the first question.
  It counts as a message. The title stays "New backstory" until the player's first message names it.
- A reply stopped before any text has `status: "stopped"` and `text: ""`.

## Limits

- `src/lib/backstory/limits.ts`: message 1500 characters, title 80, 200 messages per conversation, reply 4000, flag 600,
  history 20 messages and 12,000 characters.
- 40 messages per person and UTC day over all campaigns (`DEFAULT_BACKSTORY_DAILY`). The app owner is counted, not capped.
- One reply in flight per person and campaign (`BACKSTORY_BUSY`). Rate limit `backstoryAsk`: 30 an hour, 10 at once.
- The cost counts on the app's monthly Lorekeeper budget. `convex/lib/backstory/usage.ts` books the worst case of both
  calls, then settles the real cost. At the limit: `LOREKEEPER_CAP_DEPLOYMENT`, whatever the owner's "at the limit"
  choice for the Lorekeeper is. The Lorekeeper's per-person and per-campaign counters are not touched.

## For BS2

- `dailyLimit(ctx)` and `secretsCheckOn(ctx, campaign)` in `convex/lib/backstory/settings.ts`: change only the bodies.
- `backstoryFlags`: open flags are `by_campaign_dismissed` with `dismissedAt` undefined. The table must be read only
  behind `need: "owner"`. A flag's `conversationId` may name a deleted conversation. A flag can quote the creator's
  private pages, so a co-GM can read a point from a page they cannot open.
- Summary: start the system prompt with `SUMMARY_OPENING` (`src/lib/backstory/prompt.ts`). The e2e fake model then
  answers with two plain lines. Build its request from the conversation and the safe context only.

## For BS3

- `LOREKEEPER_CAP_DEPLOYMENT`'s message speaks of the Lorekeeper; the page may want its own words.
- The e2e fake talker always answers with one question. A message containing `FLAGME` makes the fake checker write a flag.
- `src/lib/convex-errors.ts` must include `backstoryMessages` for the error texts to show.
