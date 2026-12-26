import { expect, jest, test } from "@jest/globals";
import { act, fireEvent, screen } from "@testing-library/react-native";
import { router, Stack } from "expo-router";
import { useState, type ComponentType, type ReactNode } from "react";
import { Text } from "react-native";

import { LeaveGuard, useUnsaved } from "../../../src/features/homebrew/leave";

// Loaded without its types: they redeclare Jest's matchers for the whole project, and every other test then loses
// toBeDisabled, toHaveTextContent, ...
const { renderRouter } = jest.requireActual<{ renderRouter: (routes: Record<string, ComponentType>, options?: { initialUrl?: string }) => unknown }>("expo-router/testing-library");
const expectPath = (path: string) => (expect(screen) as unknown as { toHavePathname: (path: string) => void }).toHavePathname(path);

// Plan homebrew PH2: the guard against the real router (the editors' own tests mock it and show the app's sheet).

// The router's stack needs the real safe-area context, which jest.setup.ts replaces.
jest.mock("react-native-safe-area-context", () => jest.requireActual("react-native-safe-area-context"));
// The router's test library brings its own reanimated mock, which the app's button and sheet do not run on.
jest.mock("../../../src/ui/button", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Text: Label } = require("react-native") as typeof import("react-native");
  return {
    Button: ({ children, onPress }: { children: string; onPress: () => void }) => (
      <Label accessibilityRole="button" onPress={onPress}>
        {children}
      </Label>
    ),
  };
});
jest.mock("../../../src/ui/sheet", () => ({ Sheet: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null) }));

function Part() {
  const [edited, setEdited] = useState(false);
  useUnsaved("effects", edited);
  return (
    <Text accessibilityRole="button" onPress={() => setEdited(!edited)}>
      {edited ? "Undo" : "Edit"}
    </Text>
  );
}

const routes = {
  _layout: () => <Stack />,
  index: () => <Text>The library</Text>,
  entry: () => (
    <LeaveGuard unsaved={null}>
      <Part />
    </LeaveGuard>
  ),
};

test("Back is held only while something is unsaved, and goes through once the GM leaves", async () => {
  await renderRouter(routes, { initialUrl: "/" });
  await act(() => router.push("/entry"));
  await act(() => router.back());
  expectPath("/");

  await act(() => router.push("/entry"));
  await fireEvent.press(screen.getByRole("button", { name: "Edit" }));
  await act(() => router.back());
  expectPath("/entry");
  expect(screen.getByText(/^Your changes to the effects are not saved\./)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Keep editing" }));
  expectPath("/entry");

  await act(() => router.back());
  await fireEvent.press(screen.getByRole("button", { name: "Leave without saving" }));
  expectPath("/");
});
