"use client";

import { ExternalLink } from "lucide-react";
import { useParams } from "next/navigation";

import { SlotBoundary } from "@/components/party/session/boundary";
import { useFeature } from "@/lib/use-feature";

import { BACKSTORY_LINK } from "./copy";

/**
 * "Need help planning a backstory?" on the character wizard and the sheet: opens the campaign's Backstory page in a new
 * tab, so an unfinished wizard stays open. Nothing while the feature is off. Its own error boundary (CL1): a failed
 * feature query hides the link and leaves the form alone.
 */
export function BackstoryLink() {
  return (
    <SlotBoundary>
      <OpenLink />
    </SlotBoundary>
  );
}

function OpenLink() {
  const on = useFeature("backstory");
  const params = useParams<{ campaignId?: string }>();
  const campaignId = params?.campaignId;
  if (!on || !campaignId) return null;
  return (
    <a
      href={`/campaigns/${campaignId}/backstory`}
      target="_blank"
      rel="noopener"
      className="inline-flex min-h-11 items-center gap-1.5 self-start text-[16px] text-[#3d5e2e] underline underline-offset-4 hover:text-[#2a1f14] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3d5e2e]"
    >
      {BACKSTORY_LINK}
      <ExternalLink size={15} aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
