import { useLocalSearchParams } from "expo-router";

import { EntryScreen } from "../../../../../../src/features/homebrew";
import { firstParam } from "../../../../../../src/shell/campaign-provider";

export { RouteErrorBoundary as ErrorBoundary } from "../../../../../../src/shell/route-error";

export default function HomebrewEntryPage() {
  const params = useLocalSearchParams<{ type: string; entryId: string }>();
  return <EntryScreen entryId={firstParam(params.entryId)} type={firstParam(params.type)} />;
}
