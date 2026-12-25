import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

type Manifest = { dependencies: Record<string, string> };
const manifest = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Manifest;

// docs/tasks/TASK-SW2.md: the two pins an ordinary upgrade must not move by accident.
describe("dependency pins shared by the website and the phone app", () => {
  const web = manifest("package.json").dependencies;
  const phone = manifest("apps/mobile/package.json").dependencies;

  it("both use the same exact convex version", () => {
    expect(web.convex).toMatch(/^\d+\.\d+\.\d+$/);
    expect(phone.convex).toBe(web.convex);
  });

  it("both keep @convex-dev/auth at 0.0.100 (0.0.101 swaps the password hashing library)", () => {
    expect(web["@convex-dev/auth"]).toBe("0.0.100");
    expect(phone["@convex-dev/auth"]).toBe("0.0.100");
  });
});
