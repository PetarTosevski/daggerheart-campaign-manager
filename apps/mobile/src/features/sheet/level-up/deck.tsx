import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { MAX_LEVEL } from "../../../../../../src/lib/domain/characters";
import { cardsWithin, deckDomains, DOMAIN_CARD_CAP, isAboveLevel, type Tier } from "../../../../../../src/lib/domain/level-up";
import type { ResolvedCard } from "../../../../../../src/lib/homebrew/resolve/card";
import { cardName, sourcesFor } from "../../../../../../src/lib/party/level-up";
import { DOMAINS } from "../../../../../../src/lib/srd/domain-cards";
import type { DomainCard } from "../../../../../../src/lib/srd/types";
import type { CharacterSheet } from "../../../../../../src/lib/validation/characters";

import { useHomebrewOverlay } from "../../../shell/campaign-provider";
import { colors } from "../../../theme/colors";
import { type } from "../../../theme/fonts";
import { radius, space } from "../../../theme/spacing";
import { Button } from "../../../ui/button";
import { homebrewTag } from "../catalog";

import { useLevelUpDraft } from "./draft";

// The level-up's Domain card step: a port of the website's Domain Deck in level-up mode
// (src/app/(gm)/campaigns/[campaignId]/party/[characterId]/sections/domains.tsx, `DomainDeck`; dcm-znjd). It lists the
// cards the character may take at the new level from its domains, with a multiclass domain picked this level (CB 110):
// `cardsWithin` at the new level (card level within the reach, half the level for the multiclass domain; not owned; the
// campaign's sources; L3 Manual: any level, marked "above level"). Choosing fills the level's card first, then an
// "additional domain card" advancement's card (its tier's cap, DOMAIN_CARD_CAP), as the web's slotFor does; the draft
// sends them in `levelUp.apply` (`choice.cardId`, the pick's `targets`). Plan homebrew HB19: the cards are the campaign's
// (a replacing copy in the book card's place, the live beside and new ones added), marked Homebrew.

const TYPE_LABEL: Record<DomainCard["type"], string> = { ability: "Ability", spell: "Spell", grimoire: "Grimoire" };

/** Where a chosen card sits in the draft: the level's card or an "additional domain card" pick. */
type Slot = { kind: "card" } | { kind: "pick"; tier: number };

const domainName = (id: string) => DOMAINS.find((d) => d.id === id)?.name ?? id;

export function DomainCardStep({ sheet, hopeAndFear }: { sheet: CharacterSheet; hopeAndFear: boolean }) {
  const { level, draft, setCardId, setPickTargets, domainCardLevels: mode } = useLevelUpDraft();
  const overlay = useHomebrewOverlay();
  const [filter, setFilter] = useState("all");
  const sources = sourcesFor(hopeAndFear);
  // Reach at the new level, with a multiclass domain picked this level (CB 110), as the web's deck.
  const multiclassing = draft.picks.some((p) => p.option === "multiclass");
  const reach = multiclassing && draft.multiclass ? { ...sheet, multiclass: draft.multiclass } : sheet;
  const within = (cap: number) => cardsWithin(reach, level, cap, sources, mode, overlay);
  const reachable = within(MAX_LEVEL);

  const chosen = new Map<string, Slot>();
  if (draft.cardId) chosen.set(draft.cardId, { kind: "card" });
  for (const p of draft.picks) if (p.option === "domainCard" && p.targets?.[0]) chosen.set(p.targets[0], { kind: "pick", tier: p.tier });
  const openPicks = draft.picks
    .filter((p) => p.option === "domainCard" && !p.targets?.[0])
    .map((p) => ({ tier: p.tier, ids: new Set(within(DOMAIN_CARD_CAP[p.tier as Tier] ?? MAX_LEVEL).map((c) => c.id)) }));
  const openCount = (draft.cardId ? 0 : 1) + openPicks.length;

  /** The open slot a card would fill: the level's card first, then an "additional domain card" pick. */
  function slotFor(card: ResolvedCard): Slot | null {
    if (chosen.has(card.id)) return null;
    if (!draft.cardId) return { kind: "card" };
    const pick = openPicks.find((p) => p.ids.has(card.id));
    return pick ? { kind: "pick", tier: pick.tier } : null;
  }
  function choose(card: ResolvedCard, slot: Slot) {
    if (slot.kind === "card") setCardId(card.id);
    else setPickTargets("domainCard", slot.tier, [card.id]);
  }
  function undo(slot: Slot) {
    if (slot.kind === "card") setCardId("");
    else setPickTargets("domainCard", slot.tier, []);
  }

  const doms = deckDomains(reach);
  const active = doms.includes(filter) ? filter : "all";
  const cards = reachable
    .filter((card) => active === "all" || card.domain === active)
    .sort((a, b) => a.level - b.level || doms.indexOf(a.domain) - doms.indexOf(b.domain) || a.name.localeCompare(b.name));

  return (
    <View style={styles.stepBody}>
      <Text style={styles.stepHint}>
        {openCount > 0
          ? `Level ${level}: choose ${openCount} domain card${openCount === 1 ? "" : "s"} below.`
          : `Level ${level}: every new domain card is chosen. Undo a choice to change it.`}
      </Text>
      <View accessibilityLabel="Filter by domain" style={styles.chips}>
        {["all", ...doms].map((key) => (
          <Button
            accessibilityLabel={`Show ${key === "all" ? "all domains" : domainName(key)}${active === key ? ", shown" : ""}`}
            key={key}
            onPress={() => setFilter(key)}
            variant={active === key ? "solid" : "outline"}
          >
            {key === "all" ? "All" : domainName(key)}
          </Button>
        ))}
      </View>
      {cards.length === 0 ? <Text style={styles.muted}>No cards to choose.</Text> : null}
      <View accessibilityLabel="Domain cards for this level" style={styles.list}>
        {cards.map((card) => {
          const slot = chosen.get(card.id);
          const into = slotFor(card);
          const above = mode === "manual" && isAboveLevel(reach, card, level);
          return (
            <View key={card.id} style={[styles.card, slot ? styles.cardChosen : null]}>
              <Text style={styles.cardName}>{`${card.name}${homebrewTag(card)}`}</Text>
              <Text style={styles.muted}>
                Level {card.level} {domainName(card.domain)} {TYPE_LABEL[card.type]} · Recall {card.recallCost}
                {above ? " · Above level" : ""}
              </Text>
              <Text numberOfLines={3} style={styles.cardText}>
                {card.text}
              </Text>
              {slot ? (
                <View style={styles.chips}>
                  <Text style={styles.badge}>Chosen for level {level}</Text>
                  <Button accessibilityLabel={`Undo choice of ${card.name}`} onPress={() => undo(slot)} variant="outline">
                    Undo choice
                  </Button>
                </View>
              ) : (
                <Button
                  accessibilityLabel={`Choose ${card.name} for level ${level}`}
                  disabled={!into}
                  onPress={() => into && choose(card, into)}
                  variant="outline"
                >
                  {`Choose for level ${level}`}
                </Button>
              )}
            </View>
          );
        })}
      </View>
      <Text style={styles.muted}>Selected: {draft.cardId ? cardName(draft.cardId, overlay) : "None"}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stepBody: { gap: space[2] },
  stepHint: { color: colors.body, fontFamily: type.sans.fontFamily, fontSize: 14 },
  chips: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  list: { gap: space[2] },
  card: { borderColor: colors.line, borderRadius: radius.md, borderWidth: 1, gap: 4, padding: space[3] },
  cardChosen: { borderColor: colors.brand },
  cardName: { color: colors.ink, fontFamily: type.sans.fontFamily, fontSize: 16, fontWeight: "600" },
  cardText: { color: colors.body, fontFamily: type.sans.fontFamily, fontSize: 13 },
  badge: { color: colors.ink, fontFamily: type.sans.fontFamily, fontSize: 13, fontWeight: "600" },
  muted: { color: colors.mutedText, fontFamily: type.sans.fontFamily, fontSize: 13 },
});
