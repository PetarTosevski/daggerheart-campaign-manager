# TASK-SW7: the four findings of the security review

Status: Review. Plan: `.omc/plans/solid-website.yaml`, tracer SW7 (security review of 2026-12-25).

## 1. A pending sign-up can't be finished with somebody else's password

A second sign-up replaces the password of an account whose code was never entered. The code step checked only email
and code, so the inbox's owner could verify the account with the other person's password.

- `email-verification` now also needs the sign-up's `password`. `signUpCodeProvider` (`convex/auth.ts`) checks it in
  Convex Auth's `authorize` hook: in the transaction that accepts the code, after the code matched, before it is used.
- Every failure is `CODE_INVALID` and counts towards the ten tries per hour. A password can't be tested here without the
  right code, and the answer never says whether the email has an account.
- `replacePendingPassword` replaces a pending password only while the account is still unverified, in one transaction,
  so a replacement already under way can't land after the owner entered the code.

| Flow | Behaviour |
|---|---|
| Sign up, enter the code | Works; the form sends the password it still holds |
| Resend | After a sign-up: signs up again, which also puts the person's own password back. After a sign-in: signs in again |
| Password was replaced meanwhile | "That code is wrong or has expired. Request a new one."; Resend, then the new code, finishes |
| Same, but the code step was reached by signing in | Resend fails and says to create the account again |
| Reload at the code step (phone: app restarted) | Sign in with the same password sends a fresh code; or create the account again |
| Forgot password on a pending account | Works: the reset code sets the new password |
| Google user adding a password | Still needs the emailed code, and now the password with it |

Left as it is: somebody who knows an email can keep replacing its pending password, which costs the owner new codes (5
per hour per email) but never gives access.

## 2. The return path after sign-in stays on the site

`safeNextPath` refuses whitespace, control characters and backslashes anywhere, resolves the path against a fixed origin
and refuses what a browser would read as another host (`/<tab>/host`, `/.//host`).

## 3. One daily cap on Claude calls

`convex/lib/claudeDailyLimit.ts`: `CLAUDE_CALLS_PER_DAY = 200` for map generation and photo import together, midnight to
midnight UTC, `CLAUDE_DAILY_LIMIT` past it. Spent after the access check and the user's own limit, only when Claude is about
to be asked. One generation counts as one, also when a Sprites map makes two API calls.

## 4. Forged Apple tokens can't lock people out

- The cap over all Apple sign-ins (600 per hour, 60 at once) is spent only for a verified token.
- Before Apple's keys are fetched, each token of the right shape spends a try of the caller's address (60 per hour, 20 at
  once; IPv6 by /64) and of a global backstop (6000 per hour, 600 at once).
- Why the second limit: the local backend starts every action with fresh module state (measured with a counter), so
  `AppleKeyCache` does not save fetches between sign-ins there, and probably not in production.

## Tests

`tests/convex/auth-pending-takeover.test.ts`, `auth-signup`, `auth-guessing`, `signup-mode`, `apple-native`,
`claude-daily-limit`; `tests/unit/safe-next.test.ts`, `signin-password-form.test.tsx`;
`apps/mobile/test/features/auth/code-step-password.test.tsx`; `tests/e2e/signup.spec.ts`.

## For the orchestrator

- `apps/mobile/test/auth/sign-in.test.tsx` (not owned): both `email-verification` expectations need
  `password: "long-enough-1"`.
- Regenerate `convex/_generated` (new module `lib/claudeDailyLimit`).
