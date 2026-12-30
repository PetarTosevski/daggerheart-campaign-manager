import { afterEach, beforeEach, vi } from "vitest";

import area from "./backstory.entries";
import { runMatrix } from "./harness";

// No key: `start` / `ask` answer BACKSTORY_UNAVAILABLE past the access checks and schedule no run.
let key: string | undefined;
beforeEach(() => {
  key = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  vi.stubGlobal("fetch", () => Promise.reject(new Error("no network in the authz matrix")));
});
afterEach(() => {
  if (key !== undefined) process.env.ANTHROPIC_API_KEY = key;
  vi.unstubAllGlobals();
});

runMatrix(area);
