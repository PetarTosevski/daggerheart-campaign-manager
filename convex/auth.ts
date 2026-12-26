import Google from "@auth/core/providers/google";
import { ConvexCredentials } from "@convex-dev/auth/providers/ConvexCredentials";
import { Password } from "@convex-dev/auth/providers/Password";
import {
  convexAuth,
  createAccount,
  retrieveAccount,
} from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";

import { appError } from "../src/lib/errors/app-error";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalMutation, internalQuery, type ActionCtx, type MutationCtx } from "./_generated/server";
import { resumeSelfDeletedAccount } from "./accountSelfDelete";
import { buildE2EProfile, normalizeEmail } from "./lib/allowlist";
import { AppleKeyCache, appleTokenKeyId, verifyAppleIdentityToken } from "./lib/appleIdentity";
import { enforceAppleAttemptLimit, enforceAppleSignInLimit } from "./lib/appleSignInLimit";
import { resendCodeProvider } from "./lib/authEmail";
import { enforceAuthLimit } from "./lib/authRateLimit";
import { nativeRedirectTarget } from "./lib/nativeRedirect";
import {
  createOrUpdateUser,
  PASSWORD_PROVIDER_ID,
  signUpJoinCode,
  signUpRefusal,
  type SignInArgs,
} from "./lib/users";

/**
 * The sign-up mode's answer for a password sign-up (config AD4), asked by `withAuthErrors` before the email is looked
 * up: null when a new account would be allowed, else the refusal code. It depends only on the mode, the email's
 * invites and the join code, never on whether the email has an account.
 */
export const signUpGate = internalQuery({
  args: { email: v.string(), joinCode: v.union(v.string(), v.null()) },
  returns: v.union(v.literal("SIGN_UP_CLOSED"), v.literal("SIGN_UP_INVITE_ONLY"), v.null()),
  handler: (ctx, { email, joinCode }) => signUpRefusal(ctx, email, joinCode),
});

/**
 * Puts a new password (already hashed) on a password account whose emailed code was never entered: the replacement half
 * of `withAuthErrors`' sign-up. Checks "still pending" in the same transaction as the write, so a replacement that
 * started before the owner entered the code cannot land on the account after it. False when there is no pending account.
 */
export const replacePendingPassword = internalMutation({
  args: { email: v.string(), secretHash: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { email, secretHash }) => {
    const account = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) => q.eq("provider", PASSWORD_PROVIDER_ID).eq("providerAccountId", email))
      .unique();
    if (account === null || account.emailVerified !== undefined) return false;
    await ctx.db.patch("authAccounts", account._id, { secret: secretHash });
    return true;
  },
});

/**
 * Refuses a sign-in result whose account is suspended or waiting for the owner's deletion (config AD14), so the person
 * is turned away at the sign-in screen. Asked after a password, e2e (or phone Apple) sign-in of an existing account,
 * which Convex Auth finishes without calling `createOrUpdateUser`. A deletion the account asked for itself is cancelled
 * instead and the sign-in goes on (DEL1, `accountSelfDelete.signInAllowed`).
 */
async function refuseSuspendedSignIn<T>(ctx: ActionCtx, result: T): Promise<T> {
  const userId = (result as { userId?: unknown } | null)?.userId;
  if (typeof userId === "string" && !(await ctx.runMutation(internal.accountSelfDelete.signInAllowed, { userId }))) {
    throw appError("ACCOUNT_SUSPENDED");
  }
  return result;
}

const E2E_PROVIDER_ID = "e2e";
const APPLE_PROVIDER_ID = "apple-native";

// Test-only sign-in. Always registered, so no env var is read at module scope;
// `buildE2EProfile` refuses every call unless this is a local backend with e2e
// auth enabled and the secret matches.
const e2eProvider = ConvexCredentials({
  id: E2E_PROVIDER_ID,
  authorize: async (credentials, ctx) => {
    const profile = buildE2EProfile(credentials, env);
    if (profile === null) return null;
    const existing = await retrieveAccount(ctx, {
      provider: E2E_PROVIDER_ID,
      account: { id: profile.email },
    }).catch(() => null);
    if (existing !== null) return refuseSuspendedSignIn(ctx as unknown as ActionCtx, { userId: existing.user._id });
    const { user } = await createAccount(ctx, {
      provider: E2E_PROVIDER_ID,
      account: { id: profile.email },
      profile,
    });
    return { userId: user._id };
  },
});

const MAX_PASSWORD_LENGTH = 1024;

/** Passwords need 8 characters; the error is a `ConvexError` so the client gets its own code. */
function validatePasswordRequirements(password: unknown): void {
  if (typeof password !== "string" || password.length < 8) throw appError("PASSWORD_TOO_SHORT");
  if (password.length > MAX_PASSWORD_LENGTH) throw appError("INVALID");
}

/** An email provider whose every send first spends one of the 5 hourly codes of that address. */
function limitedCodeProvider(id: string) {
  const base = resendCodeProvider(id);
  const send = base.sendVerificationRequest as unknown as (p: unknown, c: unknown) => Promise<void>;
  const sendLimited = async (params: { identifier: string }, ctx: unknown) => {
    await enforceAuthLimit(ctx as ActionCtx, "authCodeSend", params.identifier);
    await send(params, ctx);
  };
  const options = (base as unknown as { options: Record<string, unknown> }).options;
  return {
    ...base,
    sendVerificationRequest: sendLimited,
    options: { ...options, sendVerificationRequest: sendLimited },
  } as unknown as typeof base;
}

/**
 * Password hashing (Scrypt, as Convex Auth's `Password` provider does it and stores it: `salt:key`), run in the ACTION.
 *
 * Convex Auth hashes and checks a password inside its mutation, and one Scrypt takes 0.3 to 1 s of a mutation's 1 s
 * limit: on a cold or busy backend sign-ups and sign-ins failed with "Function execution timed out" (2026-12-26). So
 * `withAuthErrors` does the slow part in the action, which has no such limit, and replaces what the person typed:
 *
 * - a new password by its hash, which `storedCrypto.hashSecret` stores as it is;
 * - a password to check by the account's stored hash if it matches, else by `WRONG_PASSWORD`. In the transaction
 *   `storedCrypto.verifySecret` then only compares it with the hash stored at that moment. So the ten-tries limit, the
 *   account's state and the answers stay the library's, and a password that changed in between is refused.
 *
 * What a client sends never reaches `storedCrypto` through the password provider without this step, so a stored hash
 * is not a password.
 */
const scrypt = (
  Password() as unknown as {
    options: { crypto: { hashSecret(password: string): Promise<string>; verifySecret(password: string, hash: string): Promise<boolean> } };
  }
).options.crypto;

/** Never equal to a stored hash (those are `salt:key` in hex). */
const WRONG_PASSWORD = "wrong-password";

/** Convex Auth's stored form: a 16-byte salt and a 64-byte key, in hex. */
const STORED_HASH = /^[0-9a-f]{32}:[0-9a-f]{128}$/;

const storedCrypto = {
  hashSecret: async (hash: string) => {
    // The last line of defence: a password that skipped the action's hashing must never be stored as typed.
    if (!STORED_HASH.test(hash)) throw new Error("Refusing to store a password that is not hashed.");
    return hash;
  },
  verifySecret: async (proof: string, hash: string) => {
    if (hash === "" || proof.length !== hash.length) return false;
    let difference = 0;
    for (let i = 0; i < hash.length; i++) difference |= proof.charCodeAt(i) ^ hash.charCodeAt(i);
    return difference === 0;
  },
};

/** The stored hash of a password account, for the check in the action; null without an account or a password. */
export const passwordHash = internalQuery({
  args: { email: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { email }) => {
    const account = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) => q.eq("provider", PASSWORD_PROVIDER_ID).eq("providerAccountId", email))
      .unique();
    return account?.secret ?? null;
  },
});

/** What stands for a typed password in the transaction: the account's stored hash when it matches, else `WRONG_PASSWORD`. */
async function passwordProof(ctx: ActionCtx, email: string, password: unknown): Promise<string> {
  if (typeof password !== "string" || password.length > MAX_PASSWORD_LENGTH) return WRONG_PASSWORD;
  const hash = await ctx.runQuery(internal.auth.passwordHash, { email });
  return hash !== null && (await scrypt.verifySecret(password, hash)) ? hash : WRONG_PASSWORD;
}

type CodeAuthorize = (params: Record<string, unknown>, account: { secret?: string }) => Promise<void>;

/**
 * The sign-up code's provider: a code finishes a pending sign-up only together with that sign-up's password (SW7).
 * Anyone who knows an email may sign up with it and so replace a pending password (`withAuthErrors`); without this
 * check the owner of the inbox, entering the newest code, would verify the account with the other person's password.
 *
 * Convex Auth runs `authorize` inside the transaction that accepts the code, after the code itself matched and before
 * it is used up; `password` is what `passwordProof` made of the typed one. So the password cannot change in between, a throw here counts as one of the ten failed tries per hour
 * and answers exactly like a wrong code (`CODE_INVALID`), and a password cannot be guessed here without the code.
 */
function signUpCodeProvider(id: string) {
  const base = limitedCodeProvider(id);
  const { authorize: matchesEmail, options } = base as unknown as { authorize: CodeAuthorize; options: Record<string, unknown> };
  const authorize: CodeAuthorize = async (params, account) => {
    await matchesEmail(params, account);
    const { password } = params;
    if (typeof password !== "string" || account.secret === undefined || !(await storedCrypto.verifySecret(password, account.secret))) {
      throw new Error("The password is not the one of this sign-up.");
    }
  };
  return { ...base, authorize, options: { ...options, authorize } } as unknown as typeof base;
}

type Authorize = (params: Record<string, unknown>, ctx: ActionCtx) => Promise<unknown>;

/**
 * Convex Auth throws plain `Error`s from the password flows, and a plain `Error` reaches the browser in production
 * as "Server Error" with no message. This wraps the provider's `authorize` so each expected failure is a
 * `ConvexError<AppError>` with its own code (TASK-OS-OS3 has the spike):
 * - wrong, expired or unknown-account code, or a sign-up code without the sign-up's password (`signUpCodeProvider`)
 *   -> `CODE_INVALID` (same answer for all of them, no account probing);
 * - an existing password account on sign-up -> `EMAIL_TAKEN`, except one still UNVERIFIED (abandoned, or a link to a
 *   Google user waiting for its code), which is replaced: its password becomes the new one and a fresh code is sent
 *   (so somebody whose pending password was replaced signs up again, which is also what the form's Resend does);
 *   an email held only by a verified (Google) user is not an error: the sign-up creates a pending password account
 *   on that user (`createOrUpdateUser`) and the code links it;
 * - a reset for an unknown email answers like a known one (no error, no email), so reset reveals nothing;
 * - too many wrong passwords -> `RATE_LIMITED` (at sign-in, and at a sign-up on an existing account).
 * It also lower-cases `params.email`, because Convex Auth compares the raw value with the stored account id.
 */
function withAuthErrors(base: ReturnType<typeof Password>) {
  const options = (base as unknown as { options: { authorize: Authorize } }).options;
  const inner = options.authorize;
  const authorize: Authorize = async (raw, ctx) => {
    const flow = raw.flow;
    const email = typeof raw.email === "string" ? normalizeEmail(raw.email) : undefined;
    const params: Record<string, unknown> = email === undefined ? { ...raw } : { ...raw, email };
    try {
      // Without an email the steps below (hashing included) would be skipped.
      if (flow === "signUp" && !email) throw appError("INVALID");
      if (flow === "signUp" && email !== undefined) {
        validatePasswordRequirements(params.password);
        await enforceAuthLimit(ctx, "authSignUp", email);
        await enforceAuthLimit(ctx, "authSignUpGlobal");
        // Sign-up mode (AD4), after the rate limits (so join-code guesses spend tokens) and before the email is looked
        // up: a refused sign-up gets the same answer whether or not the email has an account. This also refuses a
        // Google user adding a password while sign-ups are refused (they keep signing in with Google).
        const refusal = await ctx.runQuery(internal.auth.signUpGate, {
          email,
          joinCode: signUpJoinCode(params.joinCode),
        });
        if (refusal !== null) throw appError(refusal);
        const found = await retrieveAccount(ctx, { provider: PASSWORD_PROVIDER_ID, account: { id: email } }).catch(
          (error: unknown) => {
            if (error instanceof Error && error.message === "InvalidAccountId") return null;
            throw error;
          },
        );
        if (found !== null && found.account.emailVerified !== undefined) throw appError("EMAIL_TAKEN");
        const secretHash = await scrypt.hashSecret(params.password as string);
        params.password = secretHash;
        if (found !== null) {
          // A password account whose code was never entered is pending, whoever holds the user (an abandoned
          // sign-up, or a Google user's link waiting for its code). A verified one belongs to its owner (refused above).
          // False: its code was entered since the read above, so it now belongs to its owner.
          if (!(await ctx.runMutation(internal.auth.replacePendingPassword, { email, secretHash }))) throw appError("EMAIL_TAKEN");
        }
      }
      if ((flow === "signIn" || flow === "email-verification") && params.password !== undefined) {
        params.password = await passwordProof(ctx, email ?? "", params.password);
      }
      if (flow === "reset-verification" && params.newPassword !== undefined) {
        validatePasswordRequirements(params.newPassword);
        params.newPassword = await scrypt.hashSecret(params.newPassword as string);
      }
      return await refuseSuspendedSignIn(ctx, await inner(params, ctx));
    } catch (error) {
      if (error instanceof ConvexError) throw error;
      const message = error instanceof Error ? error.message : "";
      const isCodeFlow = flow === "email-verification" || flow === "reset-verification";
      if (message === "Could not verify code" || message === "Invalid code") throw appError("CODE_INVALID");
      // Convex Auth 0.0.100 refuses a code for an email that is already verified: the same answer as any dead code.
      if (message === "Email is already verified") throw appError("CODE_INVALID");
      if (message === "InvalidAccountId" && isCodeFlow) throw appError("CODE_INVALID");
      if (message === "InvalidAccountId" && flow === "reset") return null;
      if (message === "TooManyFailedAttempts" || message.endsWith(": too many failed attempts")) throw appError("RATE_LIMITED");
      throw error;
    }
  };
  return { ...base, options: { ...options, authorize } } as unknown as typeof base;
}

/**
 * Native Sign in with Apple. The app sends the identity token from
 * `AppleAuthentication.signInAsync`; this does not use Apple's OAuth redirect
 * and does not read an Apple client secret. A verified email joins an existing
 * verified user. A Hide My Email address is a different email, so it creates
 * its own user. A later sign-in can omit the email when this Apple user id
 * already has an account.
 */
/**
 * Apple's signing keys, kept while the isolate keeps its module state (dcm-gdzi.6). That saves fetches where it holds,
 * but is no limit on them: `enforceAppleAttemptLimit` is.
 */
const appleKeys = new AppleKeyCache();

const appleNativeProvider = ConvexCredentials({
  id: APPLE_PROVIDER_ID,
  authorize: async (credentials, ctx) => {
    const identityToken = credentials.identityToken;
    const nonce = credentials.nonce;
    if (typeof identityToken !== "string" || typeof nonce !== "string") throw appError("INVALID");
    if (identityToken.length === 0 || identityToken.length > 8192 || nonce.length === 0 || nonce.length > 256) {
      throw appError("INVALID");
    }
    const name = typeof credentials.name === "string" ? credentials.name.trim().slice(0, 80) : "";
    // The one-time code Apple hands the app with the identity token (optional: older app builds omit it). Traded for a
    // refresh token after sign-in so a later Delete account can revoke it (DEL1, `rememberAppleSignIn`).
    const authorizationCode = credentials.authorizationCode;
    if (authorizationCode !== undefined && (typeof authorizationCode !== "string" || authorizationCode.length === 0 || authorizationCode.length > 2048)) {
      throw appError("INVALID");
    }
    // Shape first (no fetch, nothing spent), then the caller's own limit on tries, then Apple's keys and the check, and
    // only for a verified token the cap over all sign-ins, so forged tokens cannot use that one up (SW7).
    let kid;
    try {
      kid = appleTokenKeyId(identityToken);
    } catch {
      throw appError("FORBIDDEN");
    }
    await enforceAppleAttemptLimit(ctx as unknown as ActionCtx);
    let keys;
    try {
      keys = await appleKeys.keysFor(kid);
    } catch {
      // Apple's keys could not be fetched: an outage, not a forged token, so the person may simply try again.
      throw appError("SIGN_IN_UNAVAILABLE");
    }
    let identity;
    try {
      identity = await verifyAppleIdentityToken({ identityToken, nonce, keys });
    } catch (error) {
      if (error instanceof ConvexError) throw error;
      throw appError("FORBIDDEN");
    }
    await enforceAppleSignInLimit(ctx);
    const existing = await retrieveAccount(ctx, {
      provider: APPLE_PROVIDER_ID,
      account: { id: identity.subject },
    }).catch((error: unknown) => {
      if (error instanceof Error && error.message === "InvalidAccountId") return null;
      throw error;
    });
    // The bundle id the verified token was issued to: the client id Apple wants when the code is traded and revoked.
    const clientId = verifiedAudience(identityToken);
    const remember = async (userId: Id<"users">) => {
      if (typeof authorizationCode !== "string" || clientId === null) return;
      await ctx.scheduler.runAfter(0, internal.accountSelfDelete.rememberAppleSignIn, { userId, clientId, authorizationCode });
    };
    // Convex Auth finishes an existing account's sign-in without createOrUpdateUser, so check suspension here (AD14).
    if (existing !== null) {
      const allowed = await refuseSuspendedSignIn(ctx as unknown as ActionCtx, { userId: existing.user._id });
      await remember(existing.user._id);
      return allowed;
    }
    const { user } = await createAccount(ctx, {
      provider: APPLE_PROVIDER_ID,
      account: { id: identity.subject },
      profile: {
        ...(identity.email !== undefined ? { email: identity.email } : {}),
        emailVerified: identity.emailVerified,
        ...(name ? { name } : {}),
      },
    });
    await remember(user._id);
    return { userId: user._id };
  },
});

/**
 * The `aud` of an identity token `verifyAppleIdentityToken` has already accepted (so it is one of `APPLE_AUDIENCES`):
 * the app's bundle id. Null when it cannot be read, which only skips remembering the refresh token.
 */
function verifiedAudience(identityToken: string): string | null {
  try {
    const segment = identityToken.split(".")[1] ?? "";
    const padded = segment.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (segment.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { aud?: unknown };
    const aud = Array.isArray(payload.aud) ? (payload.aud as unknown[])[0] : payload.aud;
    return typeof aud === "string" && aud.length > 0 ? aud : null;
  } catch {
    return null;
  }
}
/** `createOrUpdateUser` behind the self-deletion cancel (DEL1): an OAuth sign-in of an existing account. */
export async function signInCallback(ctx: MutationCtx, args: SignInArgs) {
  if (args.existingUserId !== null) await resumeSelfDeletedAccount(ctx, args.existingUserId);
  return createOrUpdateUser(ctx, args);
}

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Google({
      // The default Google profile drops `email_verified`; keep it so the
      // `createOrUpdateUser` can require a verified email.
      profile(profile) {
        return {
          id: profile.sub,
          name: profile.name,
          email: profile.email,
          image: profile.picture,
          emailVerified: profile.email_verified === true,
        };
      },
    }),
    appleNativeProvider,
    // Email + password. Sign-up follows the owner's sign-up mode (AD4); a new account works only after the emailed 6-digit code is entered
    // together with its password (`verify`), and a forgotten password is reset by another emailed code (`reset`).
    withAuthErrors(
      Password({
        id: PASSWORD_PROVIDER_ID,
        verify: signUpCodeProvider("resend-otp"),
        reset: limitedCodeProvider("resend-reset"),
        // Lengths are checked on the typed password (`withAuthErrors`); here it is already a hash.
        crypto: storedCrypto,
        profile(params) {
          const email = typeof params.email === "string" ? normalizeEmail(params.email) : "";
          const name = typeof params.name === "string" ? params.name.trim().slice(0, 80) : "";
          // The join code of a /join/<code> link (AD4): read by `createOrUpdateUser` for invite mode, never stored.
          const joinCode = signUpJoinCode(params.joinCode);
          return { email, ...(name ? { name } : {}), ...(joinCode ? { joinCode } : {}) };
        },
      }),
    ),
    e2eProvider,
  ],
  jwt: {
    // dcm-bxp.125: a random id per access token. Convex Auth signs only
    // { sub, iss, aud, iat, exp } with `iat` in whole seconds, so two tokens
    // minted for one session in the same second were byte-identical and the
    // Convex client refused the refresh as "not new" (dcm-bxp.123). Convex
    // Auth reserves the `jti` name in customClaims (it throws on it), so the
    // id goes in `token_id`. Verification is unchanged: the server still
    // checks the signature, issuer, audience and expiry of every token.
    customClaims: async () => ({ token_id: crypto.randomUUID() }),
  },
  callbacks: {
    async redirect({ redirectTo }) {
      const siteUrl = process.env.SITE_URL;
      if (siteUrl === undefined) throw new Error("Missing environment variable `SITE_URL`");
      return nativeRedirectTarget(redirectTo, siteUrl);
    },
    // The callback's ctx is typed for any data model; this app's schema is
    // the one in convex/schema.ts.
    // Signing in to an account that asked for its own deletion cancels it first (DEL1), so `createOrUpdateUser`'s
    // suspension check (AD14) refuses only what the owner set.
    createOrUpdateUser: (ctx, args) => signInCallback(ctx as unknown as MutationCtx, args as unknown as SignInArgs),
  },
});
