"use client";

import { ExternalLink } from "lucide-react";
import { useParams } from "next/navigation";

import { SlotBoundary } from "@/components/party/session/boundary";
import { useWeaverOn } from "@/lib/campaign-ai";
import { useFeature } from "@/lib/use-feature";

import { BACKSTORY_LINK } from "./copy";

/**
 * "Need help planning a backstory?" on the character wizard and the sheet: opens the campaign's Backstory page in a new
 * tab, so an unfinished wizard stays open. Nothing while the feature, or The Weaver in this campaign, is off. Its own error boundary (CL1): a failed
 * feature query hides the link and leaves the form alone.
 */
export function BackstoryLink({ about }: { about: string }) {
  return (
    <SlotBoundary>
      <OpenLink about={about} />
    </SlotBoundary>
  );
}

/** `about`: "draft" for the character being created in the wizard, else the sheet's character id. */
function OpenLink({ about }: { about: string }) {
  const weaverOn = useWeaverOn();
  const on = useFeature("backstory") && weaverOn;
  const params = useParams<{ campaignId?: string }>();
  const campaignId = params?.campaignId;
  if (!on || !campaignId) return null;
  return (
    <a
      href={`/campaigns/${campaignId}/backstory?about=${encodeURIComponent(about)}`}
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
