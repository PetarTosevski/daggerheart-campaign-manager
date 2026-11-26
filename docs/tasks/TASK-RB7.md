# TASK-RB7: Presence follow-ups

Status: Review. Plan: `.omc/plans/ready-batch-1126.yaml`, tracer RB7. Bead: dcm-9qt9 (found in config U3p,
`docs/tasks/TASK-CONFIG-PR1.md`).

## Problem

- Campaign settings, Players: the creator's ('Owner') row had no presence slot, so a co-GM viewing the roster never
  saw whether the creator was Online or Away, though `presence.list` already returns the creator's row.
- `presence.heartbeat` threw NOT_FOUND for a caller without access. A member removed while their campaign tab is open
  keeps beating (the `@convex-dev/presence` hook's timer calls `void sendHeartbeat()`), so every beat became an
  unhandled promise rejection in the browser.

## What changed

- `src/components/config/sections/players/roster.tsx`: the creator's row renders the same `PresenceSlot` as the
  member rows, with `roster.gm.userId`. The creator viewing their own roster sees themselves Online.
- `convex/presence.ts`: `heartbeat` answers the exported no-op result `NOT_PRESENT` (`{ roomToken: "", sessionToken:
  "" }`) instead of throwing when `campaignAccess` (`permissionFor`, view) gives no access: a removed member, a stranger
  or an unknown room. Nothing is written. The `returns` validator is unchanged (both fields were already strings).
  Signed-out callers still get the wrapper's UNAUTHENTICATED; an empty or over-long session id still throws INVALID
  (the hook never sends one). The no-op says no more than NOT_FOUND did: the campaign's existence and past membership
  stay hidden.
- `src/components/config/presence-beat.tsx`: no code change was needed. The library hook stores the empty tokens and
  reads an empty session token as "no session": it subscribes to no list and calls no `disconnect`. The comment says so.
- `tests/convex/authz/config-presence.entries.ts`: heartbeat's outsider row is `ok` (resolves, the matrix's "allowed"
  outcome); the value and the absence of a write are pinned in `tests/convex/presence.test.ts`.

## Tests

- `tests/convex/presence.test.ts`: a stranger and an unknown room get `NOT_PRESENT`; a removed member's beat returns
  `NOT_PRESENT`, leaves the component with no presence row for them and keeps them off `presence.list`, while a
  member's beat still writes (a non-empty session handle, a presence row in the campaign's room, Online in the list).
- `tests/unit/config/presence.test.tsx`: `PlayerRoster` marks the creator's row Online / Away from `presence.list`
  for a co-GM viewer.
- The authz matrix (`tests/convex/authz/config-presence.test.ts`) and its guard pass.

## Open

- `presence.disconnect` still throws NOT_FOUND for a caller without access. The hook only calls it with a non-empty
  session token, so after the first no-op beat it is never called; only a tab that unmounts or hides between the
  removal and its next beat (at most one interval) can still hit it. The visibility path catches it
  (`console.error`); the unmount path (`void disconnect(...)`) would drop it. Not changed here (out of the bead's scope).
