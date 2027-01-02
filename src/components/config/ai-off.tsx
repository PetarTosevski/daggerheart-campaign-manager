"use client";

import { BrandButton } from "@/components/brand/buttons";
import { AI_TEXT, WEAVER_TEXT } from "@/lib/config/ai-text";

import { openSettings } from "./shell/url";

/** The body of an AI page (the Lorekeeper, The Weaver) opened by its address while the campaign keeps it off. */
export function AiOffNotice({
  title,
  canChange,
  weaver = false,
}: {
  title: string;
  /** The GM and co-GMs, who have the switch. */
  canChange: boolean;
  /** Only The Weaver is off (its own switch), not the campaign's AI. */
  weaver?: boolean;
}) {
  const text = weaver ? WEAVER_TEXT : AI_TEXT;
  return (
    <main className="mx-auto flex max-w-[640px] flex-col items-start gap-3 px-4 py-10">
      <h1 className="m-0 font-display text-[28px] font-bold">{title}</h1>
      <p role="status" className="m-0 text-[16px]">
        {text.offNotice}
        {canChange ? ` ${text.offNoticeGm}` : null}
      </p>
      {canChange ? (
        <BrandButton variant="neutral" onClick={() => openSettings(weaver ? "weaver" : "ai")} aria-haspopup="dialog">
          {text.openSettings}
        </BrandButton>
      ) : null}
    </main>
  );
}
