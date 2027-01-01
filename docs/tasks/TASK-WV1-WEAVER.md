# TASK-WV1: the backstory assistant is called the Weaver

Plan `.omc/plans/answers-0101.yaml`, tracer WV1 (dcm-m7zp). User decision 2027-01-01: the assistant gets a character
name, "The Weaver", on the page and in its replies. The GM switch for the private-notes check and the link from the
sheet's story section stay.

Code, routes (`/backstory`), tables, functions and error codes keep "backstory". "The Weaver" is the name on its own,
"the Weaver" stands mid-sentence, as the Lorekeeper does.

## Where the name shows

- **Page** (`src/components/backstory/copy.ts`): heading and chat region "The Weaver", "The Weaver's reply" on each
  reply, "Write to the Weaver", the intros, the placeholder, switched off, budget used up. Also the browser tab title
  and the error screen (`src/app/(gm)/campaigns/[campaignId]/backstory/`).
- **Campaign bar** (`src/lib/campaign-sections.ts`): "The Weaver".
- **Refusals and failed replies** (`src/lib/errors/backstory.ts`): "The Weaver couldn't answer just now.", and so on.
- **Its own replies** (`src/lib/backstory/prompt.ts`): the prompt opens with "You are The Weaver." and tells it to use
  the name when it greets the player and speaks of itself. The name is only a name: no character, no history. The other
  rules are unchanged.
- **Campaign settings**, Lorekeeper: "The Weaver: check ideas against my private notes".
- **App admin**: the feature switch and the limit card are "The Weaver"; the field is "Weaver messages per person per
  day"; Recent changes says "set Weaver messages per day to N".

## Kept as "backstory" (the player's text)

- "Need help planning a backstory?" and the page's help line.
- The default conversation title "New backstory", and the saved journal page "Backstory: <title>".
- The export's "players' private backstory conversations" (`convex/adminExport.ts`, outside this tracer).

## Two specs that failed on master

- `tests/e2e/backstory.spec.ts`: stale. Since 6035475a25 a page opened with `?about=draft` (the wizard's link) waits for
  a new conversation instead of opening the latest. The spec's phone check reloaded that address and expected the two
  replies. It now goes to `/backstory` without `about`. The new opening of 5478e2fcdb is not the cause: the fake model
  answers the same whatever the prompt's rules say.
- `tests/e2e/admin-superadmin.spec.ts`: `adminBackstory.settings` and `adminBackstory.setDailyLimit` were not in its
  list. Both are now refused for the GM and the player (with an out-of-range number, so a leak would change nothing),
  and the owner reads and sets the limit, which is put back in `finally`.

## Tests outside this tracer that need the new name

- `tests/unit/campaign-sections.test.ts:10`: label `"Backstory"` becomes `"The Weaver"`.
- `tests/unit/error-boundaries-redirect.test.tsx:40`: `"Backstory failed to load."` becomes `"The Weaver failed to load."`.
- `tests/unit/admin/features.test.tsx:130`: `"Backstory assistant"` becomes `"The Weaver"`.
- `tests/e2e/app-bar.spec.ts:20`: the last entry of `NAV_GM`, `"Backstory"`, becomes `"The Weaver"`.
- `tests/e2e/journal-redirects.spec.ts:54`: the last link, `"Backstory"`, becomes `"The Weaver"`.

`tests/unit/admin/overview.test.tsx:247` also fails, without this change: it expects "29 Oct · 21:05", and since the year
turned the page writes "29 Oct 2026 · 21:05".

## Tests run

- `pnpm lint:web`, `pnpm typecheck:web`: clean.
- vitest: `tests/unit/backstory` and `tests/unit/backstory-web` 55 passed (a new one pins the name and the "never writes
  it" rules in the prompt); `tests/convex/backstory-*` 55 passed.
- e2e, each alone: `backstory.spec.ts` 2 passed, `admin-superadmin.spec.ts` 1 passed. With the old `page.reload()` put
  back, the first fails as it did on master (expected 2 replies, received 0).
