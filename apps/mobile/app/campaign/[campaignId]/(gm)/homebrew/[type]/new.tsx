import { useLocalSearchParams } from "expo-router";

import { NewScreen } from "../../../../../../src/features/homebrew";
import { firstParam } from "../../../../../../src/shell/campaign-provider";

export { RouteErrorBoundary as ErrorBoundary } from "../../../../../../src/shell/route-error";

export default function HomebrewNewPage() {
  const params = useLocalSearchParams<{ type: string }>();
  return <NewScreen type={firstParam(params.type)} />;
}
