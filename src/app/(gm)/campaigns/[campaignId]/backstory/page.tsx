"use client";

import { useLayoutEffect, useRef } from "react";

import { BackstoryView } from "@/components/backstory";
import { BACKSTORY_NAME } from "@/components/backstory/copy";
import { rootScale } from "@/lib/css-zoom";

import { useCampaign } from "../campaign-shell";

/** The Backstory page (plan backstory-assistant, BS3): one screen tall under the campaign header, as the Lorekeeper's. */
export default function BackstoryPage() {
  const campaign = useCampaign();
  const root = useRef<HTMLDivElement>(null);
  // The campaign header has no fixed height: measure it into --lk-top (DOM only, no state), which sets the page's height.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    // Client px over the root zoom: --lk-top is a CSS length.
    const measure = () => el.style.setProperty("--lk-top", `${Math.round((el.getBoundingClientRect().top + window.scrollY) / rootScale())}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return (
    <div ref={root} className="lk-root bs-root" data-page="" data-role={campaign.role === "gm" ? "gm" : "player"}>
      <title>{`${BACKSTORY_NAME} · ${campaign.name}`}</title>
      <BackstoryView campaign={campaign} />
    </div>
  );
}
