// A pending password sign-up can't be finished with somebody else's password (plan solid-website, SW7). Anyone who knows
// an email may sign up with it and replace the pending password, so the code step also proves the password of the person
// who enters the code. Resend is a stubbed `fetch`; assertions use ConvexError.data.code, never message text.
import { generateKeyPairSync } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "../../convex/_generated/api";
import { errorCode } from "./helpers";
import { makeTest } from "./setup";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const EMAIL = "vera@example.com";
const VICTIM = "victim password";
const ATTACKER = "attacker password";
let codes: string[] = [];

beforeEach(() => {
  codes = [];
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubEnv("CONVEX_SITE_URL", "https://auth-takeover.example.test");
  vi.stubEnv("SITE_URL", "https://app.example.test");
  vi.stubEnv("AUTH_RESEND_KEY", "re_test_key");
  vi.stubEnv("MAIL_FROM", "Duality Heart <noreply@dualityheart.com>");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      codes.push(/Your code: (\d{6})/.exec((JSON.parse(init.body) as { text: string }).text)![1]);
      return { ok: true, status: 200 };
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type T = ReturnType<typeof makeTest>;
type Params = Record<string, string | number>;

/** What a caller sees: "signed-in", "none" (no session) or the error's code ("error" for a plain error). */
async function call(t: T, params: Params, provider?: string): Promise<string> {
  try {
    const result = (await t.action(api.auth.signIn, { ...(provider ? { provider } : {}), params })) as { tokens?: unknown } | null;
    return result?.tokens ? "signed-in" : "none";
  } catch (error) {
    const code: unknown = errorCode(error);
    return typeof code === "string" ? code : "error";
  }
}
const pw = (t: T, params: Params) => call(t, params, "password");
const signUp = (t: T, password: string) => pw(t, { flow: "signUp", email: EMAIL, password, name: "Vera" });
const signInPw = (t: T, password: string) => pw(t, { flow: "signIn", email: EMAIL, password });
const enter = (t: T, code: string, password: string) => pw(t, { flow: "email-verification", email: EMAIL, code, password });
const newest = () => codes[codes.length - 1]!;
const wrongCode = (right: string, i = 0) => String((Number(right) + 1 + i) % 1_000_000).padStart(6, "0");
const state = (t: T) =>
  t.run(async (ctx) => ({
    users: await ctx.db.query("users").collect(),
    password: (await ctx.db.query("authAccounts").collect()).find((a) => a.provider === "password"),
    sessions: await ctx.db.query("authSessions").collect(),
  }));

describe("a pending sign-up whose password somebody else replaced", () => {
  it("isn't verified by the victim's code step, and the attacker never gets in; signing up again is the way on", async () => {
    const t = makeTest();
    await signUp(t, VICTIM);
    await signUp(t, ATTACKER);
    // The victim enters the newest code, from an email that looks the same.
    expect(await enter(t, newest(), VICTIM)).toBe("CODE_INVALID");
    let now = await state(t);
    expect(now.password?.emailVerified).toBeUndefined();
    expect(now.users[0]?.emailVerificationTime).toBeUndefined();
    expect(now.sessions).toEqual([]);
    expect(await signInPw(t, ATTACKER)).not.toBe("signed-in");

    // "Request a new one": the form's Resend signs up again, which puts the victim's password back.
    expect(await signUp(t, VICTIM)).toBe("none");
    expect(await enter(t, newest(), VICTIM)).toBe("signed-in");
    expect(await signInPw(t, VICTIM)).toBe("signed-in");
    expect(await signInPw(t, ATTACKER)).not.toBe("signed-in");
    now = await state(t);
    expect(now.users).toHaveLength(1);
  });

  it("doesn't let the attacker into a Google user's account", async () => {
    const t = makeTest();
    const googleId = await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", { email: EMAIL, emailVerificationTime: 1 });
      await ctx.db.insert("authAccounts", { userId, provider: "google", providerAccountId: "sub-1" });
      return userId;
    });
    await signUp(t, VICTIM);
    await signUp(t, ATTACKER);
    expect(await enter(t, newest(), VICTIM)).toBe("CODE_INVALID");
    expect(await signInPw(t, ATTACKER)).not.toBe("signed-in");
    expect((await state(t)).sessions).toEqual([]);

    await signUp(t, VICTIM);
    expect(await enter(t, newest(), VICTIM)).toBe("signed-in");
    expect((await state(t)).password?.userId).toBe(googleId);
    expect(await signInPw(t, ATTACKER)).not.toBe("signed-in");
  });

  it("a password reset by code is a way on too", async () => {
    const t = makeTest();
    await signUp(t, VICTIM);
    await signUp(t, ATTACKER);
    await pw(t, { flow: "reset", email: EMAIL });
    expect(await pw(t, { flow: "reset-verification", email: EMAIL, code: newest(), newPassword: "a third password" })).toBe("signed-in");
    expect(await signInPw(t, "a third password")).toBe("signed-in");
    expect(await signInPw(t, ATTACKER)).not.toBe("signed-in");
  });

  it("a replacement that lands after the code was entered changes nothing", async () => {
    // The attacker's sign-up read the account as pending, then the owner's code verified it, then the write arrives.
    const t = makeTest();
    await signUp(t, VICTIM);
    expect(await t.mutation(internal.auth.replacePendingPassword, { email: EMAIL, secretHash: "pending" })).toBe(true);
    await signUp(t, VICTIM);
    expect(await enter(t, newest(), VICTIM)).toBe("signed-in");
    const before = (await state(t)).password?.secret;
    expect(await t.mutation(internal.auth.replacePendingPassword, { email: EMAIL, secretHash: "late" })).toBe(false);
    expect((await state(t)).password?.secret).toBe(before);
  });
});

describe("the code step's password check", () => {
  it("a missing or malformed password is CODE_INVALID and leaves the code usable", async () => {
    const t = makeTest();
    await signUp(t, VICTIM);
    expect(await pw(t, { flow: "email-verification", email: EMAIL, code: newest() })).toBe("CODE_INVALID");
    expect(await pw(t, { flow: "email-verification", email: EMAIL, code: newest(), password: 5 })).toBe("CODE_INVALID");
    expect(await enter(t, newest(), VICTIM)).toBe("signed-in");
  });

  it("answers the same whichever of code, password and account is wrong", async () => {
    const t = makeTest();
    await signUp(t, VICTIM);
    const right = newest();
    expect(await enter(t, wrongCode(right), VICTIM)).toBe("CODE_INVALID");
    expect(await enter(t, wrongCode(right), "not the password")).toBe("CODE_INVALID");
    expect(await enter(t, right, "not the password")).toBe("CODE_INVALID");
    expect(await pw(t, { flow: "email-verification", email: "nobody@example.com", code: right, password: VICTIM })).toBe("CODE_INVALID");
    // A verified account too: its right password gives nothing away here.
    expect(await enter(t, right, VICTIM)).toBe("signed-in");
    expect(await enter(t, right, VICTIM)).toBe("CODE_INVALID");
    expect(await enter(t, right, "not the password")).toBe("CODE_INVALID");
  });

  it("a wrong password with the right code counts as a failed try: ten, then even the right pair is refused", async () => {
    const t = makeTest();
    await signUp(t, VICTIM);
    for (let i = 0; i < 10; i++) expect(await enter(t, newest(), `wrong pass ${i}`)).toBe("CODE_INVALID");
    expect(await enter(t, newest(), VICTIM)).toBe("CODE_INVALID");
    expect((await state(t)).sessions).toEqual([]);
  });

  it.each([
    ["no provider", undefined],
    ["the code's own provider", "resend-otp"],
  ])("the right code without the password doesn't get past it through %s", async (_name, provider) => {
    const t = makeTest();
    await signUp(t, VICTIM);
    expect(await call(t, { email: EMAIL, code: newest() }, provider)).not.toBe("signed-in");
    expect((await state(t)).password?.emailVerified).toBeUndefined();
  });

  it("after a reload, signing in sends a fresh code, and that code with the same password finishes", async () => {
    const t = makeTest();
    await signUp(t, VICTIM);
    expect(await signInPw(t, VICTIM)).toBe("none");
    expect(codes).toHaveLength(2);
    expect(await enter(t, newest(), VICTIM)).toBe("signed-in");
  });
});
