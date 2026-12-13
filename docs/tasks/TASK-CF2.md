# TASK-CF2: the Lorekeeper suggests a rule switch for a ruling

Status: Review. Bead dcm-jh6d.74 (epic dcm-jh6d, config part C). Plan `.omc/plans/config-close.yaml`, tracer CF2.

## Behaviour

- Pinning a ruling (from an answer or with "Add a house rule") or changing its text schedules
  `lorekeeperRuleMatch.run` in the same mutation. Saving never waits for it and never fails because of it.
- The run asks the Lorekeeper's model once, through its own client (`messagesStream`), for at most one settable rule of
  the campaign's frame and the value the ruling describes (structured output). The reply is checked against the registry:
  unknown rule, Book-only rule, another frame's rule, unknown mode or a number out of range gives no suggestion.
- The ask counts like a question of the GM who saved the ruling: `caps.reserve` before the call, the real cost settled
  after it. No key, a cap reached, an archived or deleted campaign, or a failed call: nothing is shown.
- House rules shows "Matches a rule switch: <name> → <mode>" under the ruling. Apply calls `ruleSettings.set` (GM and
  co-GM, refused with its own text while a session is live). Dismiss is stored. Changing the text clears both.
- Players: `lorekeeperRulings.list` is unchanged; only the GM query `lorekeeperRulings.suggestions` returns a match.

## Data

`lorekeeperRulings` (widened, both optional, typed so no `schemaVersion`):

- `ruleSuggestion`: `{ ruleId, value, param? }` (`ruleMatchValidator`).
- `ruleSuggestionDismissedAt`: when the GM dismissed it.

A reservation has no row here, so `start` schedules `release` (5 minutes) to give it back if the run dies; `finish`
cancels that job.

## Open questions

Narrowest reading taken; the user may revise.

1. **Number with a mode.** When the ruling names the row's number (darkness +3, 4 tokens per PC), the suggestion carries
   the mode and the number, and Apply writes them one field per call, the mode first. If the second call fails, the mode
   stays set, the refusal shows and Apply can be pressed again.
2. **After Apply** nothing extra is stored: the suggestion hides while the campaign already plays the rule that way. If
   the GM later switches the rule back, it shows again until dismissed.
3. **Title.** The model gets the ruling's title and text; only a changed text asks again, a changed title does not.
4. **Who pays.** Each ask uses one of the saving GM's daily questions, also when nothing matches.
5. **One pass.** No stronger-model retry, no books, no internet. Past the monthly limit with "Shorter answers" the ask
   still runs, as a short one, like a question.
6. **Older rulings** are not searched until their text is edited.
7. **Phone app and the Lorekeeper page's Rulings card** don't show suggestions; only Campaign settings > House rules.
