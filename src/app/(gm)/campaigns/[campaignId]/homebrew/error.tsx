"use client";

import { CampaignRouteError, type RouteErrorProps } from "@/components/route-error";

/** The Homebrew page failed to render (rule 11): the campaign chrome stays, with the reason and a retry. */
export default function HomebrewError(props: RouteErrorProps) {
  return <CampaignRouteError {...props} title="Homebrew" what="Homebrew failed to load." />;
}
