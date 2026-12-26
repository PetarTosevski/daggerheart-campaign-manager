import { Stack } from "expo-router";

export { RouteErrorBoundary as ErrorBoundary } from "../../../../src/shell/route-error";

/** GM-only routes. The parent stack's `Stack.Protected` keeps a player off this navigator. */
export default function GmLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="adversaries" options={{ title: "Adversaries" }} />
      <Stack.Screen name="adversaries/[encounterId]" options={{ title: "Encounter" }} />
      <Stack.Screen name="packs" options={{ title: "Packs" }} />
      <Stack.Screen name="homebrew" options={{ title: "Homebrew" }} />
      <Stack.Screen name="homebrew/[type]/copy" options={{ title: "Copy from the book" }} />
      <Stack.Screen name="homebrew/[type]/new" options={{ title: "New homebrew" }} />
      <Stack.Screen name="homebrew/[type]/[entryId]" options={{ title: "Homebrew" }} />
    </Stack>
  );
}
