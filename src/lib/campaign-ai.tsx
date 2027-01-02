"use client";

import { createContext, useContext, type ReactNode } from "react";

import type { TableSettings } from "./config/campaign-settings";

/**
 * Whether the open campaign uses AI (`settings.aiEnabled`, plan ai-switch), for everything that hides with it: the
 * Lorekeeper, The Weaver, The Scribe, the map generator and Furnish. The campaign shell provides it from the campaign
 * it already holds, so no reader subscribes to anything and nothing flickers. This only decides what shows; the server
 * refuses by itself (`convex/lib/ai.ts`). Outside a campaign it is on.
 */
const AiContext = createContext(true);
const WeaverContext = createContext(true);

export function CampaignAiProvider({ settings, children }: { settings: Partial<TableSettings> | undefined; children: ReactNode }) {
  const aiOn = settings?.aiEnabled !== false;
  return (
    <AiContext.Provider value={aiOn}>
      <WeaverContext.Provider value={aiOn && settings?.backstoryEnabled !== false}>{children}</WeaverContext.Provider>
    </AiContext.Provider>
  );
}

export function useAiOn(): boolean {
  return useContext(AiContext);
}

/** Whether The Weaver is on in the open campaign: AI is, and the GM has not turned The Weaver off (`backstoryEnabled`). */
export function useWeaverOn(): boolean {
  return useContext(WeaverContext);
}
