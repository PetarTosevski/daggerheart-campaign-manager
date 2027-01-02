"use client";

import { BrandButton } from "@/components/brand/buttons";
import { AI_TEXT } from "@/lib/config/ai-text";

import { openSettings } from "./shell/url";

/** The body of an AI page (the Lorekeeper, The Weaver) opened by its address while the campaign keeps AI off. */
export function AiOffNotice({ title, canChange }: { title: string; /** The GM and co-GMs, who have the switch. */ canChange: boolean }) {
  return (
    <main className="mx-auto flex max-w-[640px] flex-col items-start gap-3 px-4 py-10">
      <h1 className="m-0 font-display text-[28px] font-bold">{title}</h1>
      <p role="status" className="m-0 text-[16px]">
        {AI_TEXT.offNotice}
        {canChange ? ` ${AI_TEXT.offNoticeGm}` : null}
      </p>
      {canChange ? (
        <BrandButton variant="neutral" onClick={() => openSettings("ai")} aria-haspopup="dialog">
          {AI_TEXT.openSettings}
        </BrandButton>
      ) : null}
    </main>
  );
}
