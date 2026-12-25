import { describe, expect, it } from "vitest";

import { safeNextPath } from "@/lib/safe-next";

describe("safeNextPath", () => {
  it("keeps same-site paths", () => {
    expect(safeNextPath("/join/ABCD2345")).toBe("/join/ABCD2345");
    expect(safeNextPath("/campaigns/x?y=1")).toBe("/campaigns/x?y=1");
  });

  it("falls back to / for anything that could leave the site", () => {
    for (const bad of [null, undefined, "", "https://evil.test", "//evil.test", "/\\evil.test", "join"]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });

  // Browsers drop tabs and newlines from a URL and read "\\" as "/", so each of these would open evil.example (SW7).
  it.each(["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\t\\evil.example", "/\n\t//evil.example", "\t//evil.example", " //evil.example"])(
    "refuses %j, which a browser reads as another site",
    (bad) => {
      expect(safeNextPath(bad)).toBe("/");
    },
  );

  it("refuses control characters, spaces and backslashes anywhere in the path", () => {
    for (const bad of ["/a\tb", "/a b", "/a\\b", "/a\u0000", "/a\u007f", "/a\u00a0b", "/a\u2028b", "/campaigns/x?y=1\n"]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });

  it("refuses a path that dot segments turn into another host", () => {
    for (const bad of ["/.//evil.example", "/..//evil.example", "/a/..//evil.example", "/%2e//evil.example"]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });

  it("keeps encoded characters, queries and fragments as they are", () => {
    for (const good of ["/campaigns/x/notes?q=a%20b#top", "/join/AB%2FCD", "/campaigns/x?next=//y", "/campaigns/x?u=https://y.test/z"]) {
      expect(safeNextPath(good)).toBe(good);
    }
  });
});
