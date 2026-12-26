"use client";

import "./class-features.css";

import { ClassExtras } from "@/components/party/extras/character-extras";
import { SheetHomebrewFeatures } from "@/components/homebrew/features/grants";
import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { FeaturesPanel } from "@/components/party/features";
import { SheetBox } from "@/components/party/sheet-ui";
import type { ClassDef } from "@/lib/srd";

import { FeatureText } from "../fields";
import { useSheet } from "../sheet-context";
import { campaignFeatures } from "../sheet-helpers";

// Class Features box of page 1 (board: Party.dc.html lines 905-919): Beastform / Companion launchers
// (ClassExtras, S7), the cf rows (FeaturesPanel, S6), then the class feature text in a "Full feature text" disclosure.
// Plan homebrew HB12: the class features as the campaign has them (a replacing copy's name and text, marked Homebrew),
// and the homebrew features the GM gave this character, with Give / Take back for the GM.

export function ClassFeaturesBox({ cls }: { cls: ClassDef | undefined }) {
  const { slot, sheet } = useSheet();
  const overlay = useHomebrewOverlay();
  const features = cls ? campaignFeatures(overlay, "class", cls.id, cls.classFeatures, sheet) : [];
  return (
    <SheetBox title="Class Features">
      <ClassExtras {...slot} />
      <FeaturesPanel {...slot} />
      <SheetHomebrewFeatures campaignId={slot.campaignId} characterId={slot.character._id} given={sheet.homebrewFeatures ?? []} isGm={slot.isGm} />
      {features.length > 0 ? (
        <details className="cf-full">
          <summary className="sh-lbl">Full feature text</summary>
          <div className="cf-full-body">
            {features.map((f) => (
              <FeatureText key={f.name} name={f.name} text={f.text} />
            ))}
          </div>
        </details>
      ) : null}
    </SheetBox>
  );
}
