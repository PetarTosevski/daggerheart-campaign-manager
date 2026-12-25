// Guessing emailed codes and passwords (Convex Auth advisories GHSA-hmvv-g278-4x95, GHSA-jrf4-9rqv-jq54,
// GHSA-2rvq-qw9x-f762, GHSA-8294-qrgq-r2pw; fixed in @convex-dev/auth 0.0.100). Ten wrong tries per account per hour,
// on every way into `auth:signIn`, and no answer that tells a right code from a wrong one.
import { generateKeyPairSync } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../convex/_generated/api";
import { errorCode } from "./helpers";
import { makeTest } from "./setup";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const EMAIL = "ana@example.com";
const GOOD = "correct horse";
let codes: string[] = [];

beforeEach(() => {
  codes = [];
  vi.stubEnv("JWT_PRIVATE_KEY", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
  vi.stubEnv("CONVEX_SITE_URL", "https://auth-guessing.example.test");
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
type Params = Record<string, string>;

/** What a caller sees: "signed-in", "none" (no session) or the error's code (its message for a plain error). */
async function call(t: T, params: Params, provider?: string): Promise<string> {
  try {
    const result = (await t.action(api.auth.signIn, { ...(provider ? { provider } : {}), params })) as { tokens?: unknown } | null;
    return result?.tokens ? "signed-in" : "none";
  } catch (error) {
    const code: unknown = errorCode(error);
    if (typeof code === "string") return code;
    return error instanceof Error ? error.message : "error";
  }
}
const pw = (t: T, params: Params) => call(t, params, "password");
const wrongCode = (right: string, i: number) => String((Number(right) + 1 + i) % 1_000_000).padStart(6, "0");

async function verified(t: T) {
  await pw(t, { flow: "signUp", email: EMAIL, password: GOOD, name: "Ana" });
  expect(await pw(t, { flow: "email-verification", email: EMAIL, password: GOOD, code: codes[0] })).toBe("signed-in");
  codes = [];
}

describe("guessing emailed codes", () => {
  it("after ten wrong sign-up codes the right one is refused", async () => {
    const t = makeTest();
    await pw(t, { flow: "signUp", email: EMAIL, password: GOOD, name: "Ana" });
    for (let i = 0; i < 10; i++) expect(await pw(t, { flow: "email-verification", email: EMAIL, password: GOOD, code: wrongCode(codes[0], i) })).toBe("CODE_INVALID");
    expect(await pw(t, { flow: "email-verification", email: EMAIL, password: GOOD, code: codes[0] })).not.toBe("signed-in");
  });

  it("after ten wrong reset codes, typed in changing case, the right one is refused", async () => {
    const t = makeTest();
    await verified(t);
    await pw(t, { flow: "reset", email: EMAIL });
    const typed = (i: number) => EMAIL.split("").map((c, k) => ((i >> k) & 1 ? c.toUpperCase() : c)).join("");
    for (let i = 0; i < 10; i++) {
      expect(await pw(t, { flow: "reset-verification", email: typed(i), code: wrongCode(codes[0], i), newPassword: "brand new pass" })).toBe("CODE_INVALID");
    }
    expect(await pw(t, { flow: "reset-verification", email: EMAIL, code: codes[0], newPassword: "brand new pass" })).not.toBe("signed-in");
  });

  it.each([
    ["no provider and no email", undefined, {}],
    ["no provider and another email", undefined, { email: "other@example.com" }],
    ["the code provider and no email", "resend-reset", {}],
    ["the code provider and another email", "resend-reset", { email: "other@example.com" }],
  ] as [string, string | undefined, Params][])("a right code answers like a wrong one with %s", async (_name, provider, extra) => {
    const t = makeTest();
    await verified(t);
    await pw(t, { flow: "reset", email: EMAIL });
    const wrong = await call(t, { ...extra, code: wrongCode(codes[0], 0) }, provider);
    const right = await call(t, { ...extra, code: codes[0] }, provider);
    expect(right).not.toBe("signed-in");
    expect(right).toBe(wrong);
  });

  it("a code for an already verified email is CODE_INVALID", async () => {
    const t = makeTest();
    await verified(t);
    expect(await pw(t, { flow: "email-verification", email: EMAIL, password: GOOD, code: "123456" })).toBe("CODE_INVALID");
  });
});

describe("guessing passwords", () => {
  it("after ten wrong passwords the right one is refused at sign-in, and sign-up gives nothing away", async () => {
    const t = makeTest();
    await verified(t);
    for (let i = 0; i < 10; i++) expect(await pw(t, { flow: "signIn", email: EMAIL, password: `wrong pass ${i}` })).not.toBe("signed-in");
    expect(await pw(t, { flow: "signIn", email: EMAIL, password: GOOD })).toBe("RATE_LIMITED");
    expect(await pw(t, { flow: "signUp", email: EMAIL, password: GOOD, name: "Ana" })).toBe("EMAIL_TAKEN");
    expect(await pw(t, { flow: "signUp", email: EMAIL, password: "wrong pass", name: "Ana" })).toBe("EMAIL_TAKEN");
  });
});
