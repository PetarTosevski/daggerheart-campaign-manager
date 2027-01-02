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

export function CampaignAiProvider({ settings, children }: { settings: Partial<TableSettings> | undefined; children: ReactNode }) {
  return <AiContext.Provider value={settings?.aiEnabled !== false}>{children}</AiContext.Provider>;
}

export function useAiOn(): boolean {
  return useContext(AiContext);
}
