"use client";

import "./heritage.css";

import { useHomebrewOverlay } from "@/components/homebrew/provider";
import { HeroCard } from "@/components/party/hero-card";
import { useQuery } from "convex/react";

import { withPassiveTraits } from "@/lib/domain/characters/derived";
import type { HomebrewOverlay } from "@/lib/homebrew/overlay";
import { withEffects } from "@/lib/domain/characters/effects";
import { effectiveSpellcast, spellcastTraitOf, type MulticlassSpellcastMode } from "@/lib/domain/characters/spellcast";
import { getClass, getDomain, getSubclass, PORTRAITS, type SubclassDef } from "@/lib/srd";

import { api } from "../../../../../../../../convex/_generated/api";
import { useSheet } from "../sheet-context";
import { campaignFeatures, heritageCards } from "../sheet-helpers";

// Domains > Heritage & Subclass (board page 3): subclass cards with rank locks, multiclass cards, ancestry and
// community cards, as the board's hero cards (HeroCard, src/components/party/hero-card.tsx). Plan homebrew HB12: every
// feature as the campaign has it (a replacing copy's name and text, marked Homebrew).

type Sheet = ReturnType<typeof useSheet>["sheet"];

const titled = (trait: string) => `${trait[0]!.toUpperCase()}${trait.slice(1)}`;
const signed = (n: number) => (n >= 0 ? `+${n}` : `${n}`);

/**
 * The card's Spellcast trait line. With two different Spellcast traits (a multiclass, CB 111) the one Spellcast Rolls
 * use (`spellcastTraitOf`) says so. House rule `multiclassSpellcast` (dcm-jh6d.72): a multiclass that picked another
 * trait says which, with the value Spellcast Rolls add (`effectiveSpellcast`, traits after effects as the rolls read
 * them): "Spellcast Rolls: Strength, halved: +1".
 */
function spellcastLine(sub: SubclassDef | undefined, sheet: Sheet, mode: MulticlassSpellcastMode, overlay: HomebrewOverlay): string | undefined {
  const trait = sub?.spellcastTrait;
  if (!trait) return undefined;
  const line = `Spellcast trait: ${titled(trait)}`;
  const own = getSubclass(sheet.subclassId)?.spellcastTrait;
  const added = sheet.multiclass ? getSubclass(sheet.multiclass.subclassId)?.spellcastTrait : undefined;
  if (!own && added === trait) {
    // The scope the line read before (every feature, no Ikonis), plus the campaign's homebrew passives (HB12).
    const eff = effectiveSpellcast(sheet, mode, withPassiveTraits(withEffects(sheet), { hopeAndFear: true, ikonis: false, overlay }).traits);
    if (eff.trait && (eff.trait !== trait || eff.halved)) return `${line} · Spellcast Rolls: ${titled(eff.trait)}${eff.halved ? ", halved" : ""}: ${signed(eff.value)}`;
    return line;
  }
  const twoTraits = Boolean(own && added && own !== added);
  return twoTraits && spellcastTraitOf(sheet, mode) === trait ? `${line} (used for Spellcast Rolls)` : line;
}

/** Multiclass (CB 111): the second class's class feature and chosen domain, and one foundation card. */
function MulticlassCards({ multiclass, sheet, mode }: { multiclass: NonNullable<Sheet["multiclass"]>; sheet: Sheet; mode: MulticlassSpellcastMode }) {
  const overlay = useHomebrewOverlay();
  const cls = getClass(multiclass.classId);
  const sub = getSubclass(multiclass.subclassId);
  const domain = getDomain(multiclass.domainId)?.name ?? multiclass.domainId;
  return (
    <>
      <div role="listitem">
        <HeroCard
          kind="Multiclass"
          name={cls?.name ?? multiclass.classId}
          sub={`Domain: ${domain}`}
          features={cls ? campaignFeatures(overlay, "class", cls.id, cls.classFeatures, sheet) : []}
          art={PORTRAITS[`sub-${multiclass.subclassId}`]}
        />
      </div>
      <div role="listitem">
        <HeroCard
          kind="Multiclass subclass"
          name={sub?.name ?? multiclass.subclassId}
          tier="Foundation"
          sub={spellcastLine(sub, sheet, mode, overlay)}
          features={sub ? campaignFeatures(overlay, "subclass", sub.id, sub.foundation, sheet) : []}
          art={PORTRAITS[`sub-${multiclass.subclassId}`]}
        />
      </div>
    </>
  );
}

/** How many cards the Heritage & Subclass tab shows (its count badge). */
export function heritageCardCount(sheet: Sheet): number {
  return (getSubclass(sheet.subclassId) ? 3 : 0) + (sheet.multiclass ? 2 : 0) + heritageCards(sheet).length;
}

export function HeritageSection() {
  const { sheet, slot } = useSheet();
  const overlay = useHomebrewOverlay();
  // House rule (dcm-jh6d.72): the multiclass Spellcast line follows the campaign's mode.
  const mode = useQuery(api.ruleSettings.get, { campaignId: slot.campaignId })?.modes.multiclassSpellcast ?? "book";
  const subclass = getSubclass(sheet.subclassId);
  const subArt = PORTRAITS[`sub-${sheet.subclassId}`];
  const heritage = heritageCards(sheet, overlay);
  const subFeatures = (card: "foundation" | "specialization" | "mastery") => (subclass ? campaignFeatures(overlay, "subclass", subclass.id, subclass[card], sheet) : []);
  const spellcast = spellcastLine(subclass, sheet, mode, overlay);
  // Upgraded subclass cards (CB 110); multiclassing crosses out the mastery card (CB 111).
  const rank = sheet.subclassRank;
  const specializationLock = rank === "foundation" ? "Unlocks with your first upgraded subclass card" : undefined;
  const masteryLock =
    rank === "mastery" ? undefined : sheet.multiclass ? "Crossed out: you multiclassed" : "Unlocks with your second upgraded subclass card";

  return (
    <div className="flex flex-col gap-4">
      <p className="sh-small m-0 italic">Your subclass, ancestry and community cards. They’re always active and don’t count toward your domain card limit.</p>
      <div className="hc-grid" role="list" aria-label="Heritage and subclass cards">
        {subclass ? (
          <>
            <div role="listitem">
              <HeroCard kind="Subclass" name={subclass.name} tier="Foundation" sub={spellcast} features={subFeatures("foundation")} art={subArt} />
            </div>
            <div role="listitem">
              <HeroCard
                kind="Subclass"
                name={subclass.name}
                tier="Specialization"
                features={subFeatures("specialization")}
                art={subArt}
                locked={specializationLock}
              />
            </div>
            <div role="listitem">
              <HeroCard
                kind="Subclass"
                name={subclass.name}
                tier="Mastery"
                features={subFeatures("mastery")}
                art={subArt}
                locked={masteryLock}
              />
            </div>
          </>
        ) : null}
        {sheet.multiclass ? <MulticlassCards multiclass={sheet.multiclass} sheet={sheet} mode={mode} /> : null}
        {heritage.map((c) => (
          <div role="listitem" key={c.key}>
            <HeroCard kind={c.kind} name={c.name} features={c.features} art={c.art} note={c.note} />
          </div>
        ))}
      </div>
    </div>
  );
}
