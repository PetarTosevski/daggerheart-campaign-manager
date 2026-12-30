import { afterEach, beforeEach, vi } from "vitest";

import area from "./backstory-extras.entries";
import { runMatrix } from "./harness";

// No key: `backstorySummary.request` answers BACKSTORY_UNAVAILABLE past the access checks and schedules no run.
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
