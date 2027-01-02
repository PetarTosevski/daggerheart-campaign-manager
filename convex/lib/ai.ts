import { resolveTableSettings } from "../../src/lib/config/campaign-settings";
import { appError } from "../../src/lib/errors/app-error";
import type { Doc } from "../_generated/dataModel";

/**
 * A campaign's AI switch (`tableSettings.aiEnabled`, plan ai-switch; user 2027-01-02). Off: the Lorekeeper, The Weaver,
 * the map generator and Furnish refuse with AI_OFF, and the clients hide them and The Scribe. By the user's choice,
 * character import from photos and the matching of rulings to House rules ignore it, and the notetaker's sessions are
 * still stored (`overseer.ingest`). Nothing is deleted. An answer already on its way when the switch goes off finishes.
 */
export function aiOn(campaign: Pick<Doc<"campaigns">, "tableSettings">): boolean {
  return resolveTableSettings(campaign.tableSettings).aiEnabled;
}

/** AI_OFF while the GM keeps AI off in this campaign. */
export function assertAiOn(campaign: Pick<Doc<"campaigns">, "tableSettings">): void {
  if (!aiOn(campaign)) throw appError("AI_OFF");
}
