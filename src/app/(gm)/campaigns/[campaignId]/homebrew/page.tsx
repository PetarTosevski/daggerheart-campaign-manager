"use client";

import { HomebrewCards } from "@/components/homebrew/cards";

import { useCampaign } from "../campaign-shell";

/**
 * Homebrew (plan homebrew HB3, Q2 a): the GM's page for the campaign's own versions of book content. This slice holds
 * domain cards: copy one, change its text and its effects, replace the original or sit beside it, archive and restore.
 * Players are told it is the GM's (the server refuses them anyway).
 */
export default function HomebrewPage() {
  const campaign = useCampaign();
  return (
    <main className="mx-auto flex max-w-[1100px] flex-col gap-6 px-4 py-7 sm:px-12">
      <h1 className="m-0 font-display text-[32px] font-bold text-parchment">Homebrew</h1>
      {campaign.role === "gm" ? (
        <HomebrewCards campaignId={campaign._id} readOnly={campaign.ownerView} />
      ) : (
        <p className="m-0 text-[16px] text-[#c9d2cf]">Homebrew is the GM&apos;s page: your sheet shows the campaign&apos;s versions on its own.</p>
      )}
    </main>
  );
}
