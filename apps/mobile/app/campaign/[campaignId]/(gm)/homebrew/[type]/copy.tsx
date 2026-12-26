import { useLocalSearchParams } from "expo-router";

import { CopyScreen } from "../../../../../../src/features/homebrew";
import { firstParam } from "../../../../../../src/shell/campaign-provider";

export { RouteErrorBoundary as ErrorBoundary } from "../../../../../../src/shell/route-error";

export default function HomebrewCopyPage() {
  const params = useLocalSearchParams<{ type: string }>();
  return <CopyScreen type={firstParam(params.type)} />;
}
