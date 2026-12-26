/** @type {import('jest').Config} */
module.exports = {
  preset: "jest-expo",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  // Babel transforms of React Native and Expo are most of a cold run. Kept under node_modules/.cache (beside the
  // harness's Convex validator export) so CI restores one directory (.github/workflows/nightly.yml, mobile job).
  cacheDirectory: "<rootDir>/node_modules/.cache/jest",
  // The first test of a file also pays for its imports: on a busy machine or a CI runner that alone passes the default 5 s.
  testTimeout: 20_000,
  testMatch: ["<rootDir>/test/**/*.test.ts", "<rootDir>/test/**/*.test.tsx"],
  // One copy of convex, the one installed for this package, as Metro's singletonRoots (metro.config.js). Shared website
  // code under ../../src would otherwise load the repo root's copy, and its ConvexError would not be the class the
  // phone's errorMessage checks, so error codes would not map in tests.
  moduleNameMapper: {
    "^convex$": "<rootDir>/node_modules/convex",
    "^convex/(.*)$": "<rootDir>/node_modules/convex/$1",
  },
};
