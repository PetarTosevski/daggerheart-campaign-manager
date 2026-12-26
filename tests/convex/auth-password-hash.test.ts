// Passwords are hashed and checked in the action, not in Convex Auth's mutation, whose 1 s limit one Scrypt can use up
// (convex/auth.ts, `storedCrypto`). These hold what that move must not change: only hashes are stored, in Convex Auth's
// own form, and a stored hash is not a password.
import { generateKeyPairSync } from "node:crypto";

import { Password } from "@convex-dev/auth/providers/Password";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { errorCode } from "./helpers";
import { makeTest } from "./setup";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const EMAIL = "ana@example.com";
const GOOD = "correct horse";
const HASH = /^[0-9a-f]{32}:[0-9a-f]{128}$/;
/** Convex Auth's own hashing, as it stored every password before the move. */
const library = (Password() as unknown as { options: { crypto: { hashSecret(p: string): Promise<string>; verifySecret(p: string, h: string): Promise<boolean> } } }).options.crypto;
let codes: string[] = [];

beforeEach(() => {
  codes = [];
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubEnv("CONVEX_SITE_URL", "https://auth-hash.example.test");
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

async function call(t: T, params: Record<string, unknown>, provider = "password"): Promise<string> {
  try {
    const result = (await t.action(api.auth.signIn, { provider, params })) as { tokens?: unknown } | null;
    return result?.tokens ? "signed-in" : "none";
  } catch (error) {
    const code: unknown = errorCode(error);
    return typeof code === "string" ? code : "error";
  }
}
const accounts = (t: T) => t.run((ctx) => ctx.db.query("authAccounts").collect());
async function verified(t: T) {
  await call(t, { flow: "signUp", email: EMAIL, password: GOOD, name: "Ana" });
  expect(await call(t, { flow: "email-verification", email: EMAIL, code: codes[0], password: GOOD })).toBe("signed-in");
}

describe("password hashing in the action", () => {
  it("sign-up, a replaced pending sign-up and a reset each store a hash Convex Auth itself accepts", async () => {
    const t = makeTest();
    await call(t, { flow: "signUp", email: EMAIL, password: "first password", name: "Ana" });
    const first = (await accounts(t))[0].secret!;
    expect(first).toMatch(HASH);
    expect(await library.verifySecret("first password", first)).toBe(true);
    await call(t, { flow: "signUp", email: EMAIL, password: GOOD, name: "Ana" });
    const second = (await accounts(t))[0].secret!;
    expect(await library.verifySecret(GOOD, second)).toBe(true);
    expect(await call(t, { flow: "email-verification", email: EMAIL, code: codes[1], password: GOOD })).toBe("signed-in");
    await call(t, { flow: "reset", email: EMAIL });
    expect(await call(t, { flow: "reset-verification", email: EMAIL, code: codes[2], newPassword: "brand new pass" })).toBe("signed-in");
    const third = (await accounts(t))[0].secret!;
    expect(await library.verifySecret("brand new pass", third)).toBe(true);
    expect(await call(t, { flow: "signIn", email: EMAIL, password: GOOD })).not.toBe("signed-in");
    expect(await call(t, { flow: "signIn", email: EMAIL, password: "brand new pass" })).toBe("signed-in");
  });

  it("a password stored by Convex Auth before the move still signs in", async () => {
    const t = makeTest();
    await verified(t);
    const old = await library.hashSecret("from before the move");
    await t.run(async (ctx) => ctx.db.patch("authAccounts", (await ctx.db.query("authAccounts").first())!._id, { secret: old }));
    expect(await call(t, { flow: "signIn", email: EMAIL, password: "from before the move" })).toBe("signed-in");
    expect(await call(t, { flow: "signIn", email: EMAIL, password: GOOD })).not.toBe("signed-in");
  });

  it("the stored hash is not a password", async () => {
    const t = makeTest();
    await call(t, { flow: "signUp", email: EMAIL, password: GOOD, name: "Ana" });
    const hash = (await accounts(t))[0].secret!;
    expect(await call(t, { flow: "email-verification", email: EMAIL, code: codes[0], password: hash })).toBe("CODE_INVALID");
    expect(await call(t, { flow: "email-verification", email: EMAIL, code: codes[0], password: GOOD })).toBe("signed-in");
    expect(await call(t, { flow: "signIn", email: EMAIL, password: hash })).not.toBe("signed-in");
  });

  it.each([
    ["no email", { password: GOOD }],
    ["an empty email", { email: " ", password: GOOD }],
    ["an email that is not text", { email: 7, password: GOOD }],
  ])("a sign-up with %s is refused and stores nothing", async (_name, extra) => {
    const t = makeTest();
    expect(await call(t, { flow: "signUp", name: "Ana", ...extra })).toBe("INVALID");
    expect(await accounts(t)).toEqual([]);
  });

  it.each([[undefined], [null], [7], [""], ["x".repeat(2000)]])("signing in with the password %s is refused", async (password) => {
    const t = makeTest();
    await verified(t);
    expect(await call(t, { flow: "signIn", email: EMAIL, password })).not.toBe("signed-in");
  });

  it("wrong passwords still count: the eleventh try is RATE_LIMITED, the right password included", async () => {
    const t = makeTest();
    await verified(t);
    for (let i = 0; i < 10; i++) expect(await call(t, { flow: "signIn", email: EMAIL, password: `wrong ${i}` })).not.toBe("RATE_LIMITED");
    expect(await call(t, { flow: "signIn", email: EMAIL, password: GOOD })).toBe("RATE_LIMITED");
  });
});
