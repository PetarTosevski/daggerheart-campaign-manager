"use client";

import { HomebrewLibrary } from "@/components/homebrew/library";

import { useCampaign } from "../campaign-shell";

/**
 * Homebrew (plan homebrew HB3, HB6; Q2 a): the GM's page for the campaign's own versions of book content, opened from
 * Campaign settings. The library lists the campaign's entries by type with a search; domain cards can be copied or
 * made from scratch and every printed field edited, with earlier versions and the characters who hold them. Players
 * are told it is the GM's (the server refuses them anyway).
 */
export default function HomebrewPage() {
  const campaign = useCampaign();
  return (
    <main className="mx-auto flex max-w-[1100px] flex-col gap-6 px-4 py-7 sm:px-12">
      <h1 className="m-0 font-display text-[32px] font-bold text-parchment">Homebrew</h1>
      {campaign.role === "gm" ? (
        <HomebrewLibrary campaignId={campaign._id} readOnly={campaign.ownerView} />
      ) : (
        <p className="m-0 text-[16px] text-[#c9d2cf]">Homebrew is the GM&apos;s page: your sheet shows the campaign&apos;s versions on its own.</p>
      )}
    </main>
  );
}
