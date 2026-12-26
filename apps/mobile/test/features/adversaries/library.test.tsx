import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { router, Stack } from "expo-router";
import type { ReactNode } from "react";
import { Text } from "react-native";

import { expectPath, renderRouter } from "../../harness/router";

import { api } from "../../../src/convex";
import { AdversaryEntry, CopyAdversary, NewAdversary } from "../../../src/features/homebrew/adversary-entry";
import { HomebrewRoute } from "../../../src/features/homebrew/gate";
import { createFakeConvex, fn } from "../../harness";
import { setActiveClient } from "../../harness/session";
import { campaign, gmQueries, mounted } from "../homebrew-library/fixture";

// Plan homebrew PH3: adversaries from the Homebrew library, on the real router: what is saved leaves without a question,
// what is not asks first.

// The router's stack needs the real safe-area context, which jest.setup.ts replaces.
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context"));
jest.mock("expo-crypto", () => ({ randomUUID: () => "11111111-1111-4111-8111-111111111111" }));
jest.mock("../../../src/features/dashboard", () => ({ DashboardScreen: () => null }));
// The router's test library brings its own reanimated mock, which the app's button and sheet do not run on.
jest.mock("../../../src/ui/button", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pressable, Text: Label } = require("react-native") as typeof import("react-native");
  return {
    Button: ({ children, onPress, disabled, accessibilityLabel }: { children: string; onPress: () => void; disabled?: boolean; accessibilityLabel?: string }) => (
      <Pressable accessibilityLabel={accessibilityLabel} accessibilityRole="button" disabled={disabled} onPress={onPress}>
        <Label>{children}</Label>
      </Pressable>
    ),
  };
});
jest.mock("../../../src/ui/sheet", () => ({ Sheet: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null) }));

const HOME = "/campaign/campaign-1/homebrew";
const base = "campaign/[campaignId]/homebrew";
const calls: [string, Record<string, unknown>][] = [];

const routes = {
  _layout: () => mounted(<Stack screenOptions={{ headerShown: false }} />),
  [`${base}/index`]: () => <Text>The library</Text>,
  [`${base}/adversary/copy`]: () => <HomebrewRoute><CopyAdversary /></HomebrewRoute>,
  [`${base}/adversary/new`]: () => <HomebrewRoute><NewAdversary /></HomebrewRoute>,
  [`${base}/adversary/[entryId]`]: () => <HomebrewRoute><AdversaryEntry entryId="custom-Ash Bear" /></HomebrewRoute>,
  // The harness refuses two screens that read the library at once, as a replace does for a moment.
  [`${base}/adversary/custom-new`]: () => <Text>The new entry</Text>,
};

beforeEach(async () => {
  calls.length = 0;
  const record = (name: string, result: unknown) => (args: unknown) => {
    calls.push([name, args as Record<string, unknown>]);
    return result;
  };
  setActiveClient(
    createFakeConvex("gm", {
      queries: gmQueries({ [fn(api.campaigns.get)]: campaign("gm") }),
      mutations: {
        [fn(api.customAdversaries.create)]: record("create", { customId: "custom-new" }),
        [fn(api.customAdversaries.update)]: record("update", null),
      },
    }),
  );
  await renderRouter(routes, { initialUrl: HOME });
});

const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));

test("an entry says what it is; Back asks while something is typed, and Save goes back without asking", async () => {
  await act(() => router.push(`${HOME}/adversary/custom-Ash Bear`));
  expect(screen.getByText("Homebrew, replaces Bear in this campaign.")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Name"), "Cinder Bear");
  await act(() => router.back());
  expect(screen.getByText(/^Your changes to the adversary are not saved\./)).toBeTruthy();
  await press("Keep editing");
  expect(screen.getByLabelText("Name").props.value).toBe("Cinder Bear");

  await press("Save");
  expect(calls).toEqual([["update", { campaignId: "campaign-1", customId: "custom-Ash Bear", version: 1, patch: { name: "Cinder Bear" } }]]);
  expectPath(HOME);
});

test("a book adversary is copied to replace it, and Save opens the copy in the search's place", async () => {
  await act(() => router.push(`${HOME}/adversary/copy`));
  await fireEvent.changeText(screen.getByLabelText("Find it in the book"), "bear");
  await press("Copy Bear, Tier 1 Bruiser");
  await fireEvent.press(screen.getByRole("radio", { name: "Replaces Bear" }));
  expect(calls).toEqual([]);
  await press("Save");
  expect(calls[0]).toMatchObject(["create", { basedOn: "bear", mode: "replace", adversary: { name: "Bear", effects: expect.any(String) } }]);
  expectPath(`${HOME}/adversary/custom-new`);
  await act(() => router.back());
  expectPath(HOME);
});

test("a new one starts from the improvised statistics; Cancel makes nothing", async () => {
  await act(() => router.push(`${HOME}/adversary/new`));
  expect(screen.getByLabelText("Difficulty").props.value).toBe("11");
  await press("Cancel");
  expect(calls).toEqual([]);
  expectPath(HOME);
});
