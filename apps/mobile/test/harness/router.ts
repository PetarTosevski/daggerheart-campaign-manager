import { expect, jest } from "@jest/globals";
import { screen } from "@testing-library/react-native";
import type { ComponentType } from "react";

// expo-router's test library, loaded without its types: they redeclare Jest's matchers for the whole project, and every
// other test then fails the typecheck on toBeDisabled, toHaveTextContent, ... (ESLint refuses the import elsewhere).

type RenderRouter = (routes: Record<string, ComponentType>, options?: { initialUrl?: string }) => unknown;

/**
 * Renders `routes` (file name -> component) with the real router. Await it. Import this module before the app's own: the
 * library sets up its stand-in for reanimated as it loads.
 */
export const { renderRouter } = jest.requireActual<{ renderRouter: RenderRouter }>("expo-router/testing-library");

/** The router shows `path`. */
export function expectPath(path: string): void {
  (expect(screen) as unknown as { toHavePathname: (path: string) => void }).toHavePathname(path);
}
