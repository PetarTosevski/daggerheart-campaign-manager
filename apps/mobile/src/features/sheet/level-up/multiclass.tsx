import { StyleSheet, Text, View } from "react-native";

import { multiclassSpellcastOption, type MulticlassSpellcastMode } from "../../../../../../src/lib/domain/characters/spellcast";
import type { MulticlassChoice } from "../../../../../../src/lib/domain/level-up";
import { sourcesFor, traitLabel } from "../../../../../../src/lib/party/level-up";
import { CLASSES } from "../../../../../../src/lib/srd/classes";
import { DOMAINS } from "../../../../../../src/lib/srd/domain-cards";
import { SUBCLASSES } from "../../../../../../src/lib/srd/subclasses";
import { TRAIT_IDS, type TraitId } from "../../../../../../src/lib/srd/types";
import type { CharacterSheet } from "../../../../../../src/lib/validation/characters";

import { colors } from "../../../theme/colors";
import { type } from "../../../theme/fonts";
import { radius, space } from "../../../theme/spacing";
import { Button } from "../../../ui/button";

import { useLevelUpDraft } from "./draft";

// Port of the website's level-up multiclass picker (src/components/party/level-up/tier-pickers.tsx, dcm-p0vw): the
// choices go into the level-up draft, which sends them with `levelUp.apply` and checks them with `validateLevelUp`.

const EMPTY_MC: MulticlassChoice = { classId: "", domainId: "", subclassId: "" };

const subclassName = (id: string) => SUBCLASSES.find((s) => s.id === id)?.name;

/** Multiclass (CB 110): another class, one of its domains the character lacks, and its foundation card. */
export function MulticlassPicker({ sheet, hopeAndFear }: { sheet: CharacterSheet; hopeAndFear: boolean }) {
  const { level, draft, setMulticlass, multiclassSpellcast } = useLevelUpDraft();
  const mc = draft.multiclass ?? EMPTY_MC;
  const sources = sourcesFor(hopeAndFear);
  const own = CLASSES.find((c) => c.id === sheet.classId);
  const cls = CLASSES.find((c) => c.id === mc.classId);
  return (
    <View accessibilityLabel={`Multiclass for level ${level}`} style={styles.panel}>
      <Text accessibilityRole="header" style={styles.legend}>
        Multiclass for level {level}
      </Text>
      <Text style={styles.label}>Class</Text>
      <View style={styles.chips}>
        {CLASSES.filter((c) => c.id !== sheet.classId && sources.includes(c.source)).map((c) => (
          <Button
            accessibilityLabel={`Class: ${c.name}${mc.classId === c.id ? ", chosen" : ""}`}
            key={c.id}
            onPress={() => setMulticlass({ classId: c.id, domainId: "", subclassId: "" })}
            variant={mc.classId === c.id ? "solid" : "outline"}
          >
            {c.name}
          </Button>
        ))}
      </View>
      {cls ? (
        <>
          <Text style={styles.label}>Domain</Text>
          <View style={styles.chips}>
            {cls.domains
              .filter((d) => !own?.domains.some((x) => x === d))
              .map((d) => {
                const name = DOMAINS.find((x) => x.id === d)?.name ?? d;
                return (
                  <Button
                    accessibilityLabel={`Domain: ${name}${mc.domainId === d ? ", chosen" : ""}`}
                    key={d}
                    onPress={() => setMulticlass({ ...mc, domainId: d })}
                    variant={mc.domainId === d ? "solid" : "outline"}
                  >
                    {name}
                  </Button>
                );
              })}
          </View>
          <Text style={styles.label}>Foundation card</Text>
          <View style={styles.chips}>
            {SUBCLASSES.filter((s) => s.classId === mc.classId && sources.includes(s.source)).map((s) => (
              <Button
                accessibilityLabel={`Foundation card: ${s.name}${mc.subclassId === s.id ? ", chosen" : ""}`}
                key={s.id}
                onPress={() => setMulticlass({ classId: mc.classId, domainId: mc.domainId, subclassId: s.id })}
                variant={mc.subclassId === s.id ? "solid" : "outline"}
              >
                {s.name}
              </Button>
            ))}
          </View>
        </>
      ) : null}
      {mc.subclassId ? (
        <SpellcastChoice mc={mc} mode={multiclassSpellcast} onPick={(t) => setMulticlass({ ...mc, spellcastTrait: t })} sheet={sheet} />
      ) : null}
    </View>
  );
}

/**
 * CB 111: with a Spellcast trait on both foundation cards, the player picks which one Spellcast Rolls use; without
 * one before, the new subclass's is used (a note). Nothing shows when nothing changes. House rule `multiclassSpellcast`
 * (dcm-jh6d.72): off Book, a character without one before picks any of the six traits (no pick = the new subclass's).
 */
function SpellcastChoice({
  sheet,
  mc,
  mode,
  onPick,
}: {
  sheet: CharacterSheet;
  mc: MulticlassChoice;
  mode: MulticlassSpellcastMode;
  onPick: (trait: TraitId) => void;
}) {
  const option = multiclassSpellcastOption(sheet.subclassId, mc.subclassId, mode);
  const added = subclassName(mc.subclassId) ?? "the new subclass";
  if (option.kind === "any") {
    const picked = mc.spellcastTrait ?? option.added;
    return (
      <View style={styles.field}>
        <Text style={styles.label}>Spellcast trait for Spellcast Rolls</Text>
        <Text style={styles.note}>
          House rule (not in the books): you had no Spellcast trait, so you may use any trait.
          {option.halved ? ` A trait other than ${added}'s counts half (rounded down).` : ""}
        </Text>
        <View accessibilityLabel="Spellcast trait for Spellcast Rolls" style={styles.chips}>
          {TRAIT_IDS.map((trait) => {
            const text = `${traitLabel(trait)}${trait === option.added ? ` (${added})` : option.halved ? " (halved)" : ""}`;
            return (
              <Button
                accessibilityLabel={`Spellcast trait: ${text}${picked === trait ? ", chosen" : ""}`}
                key={trait}
                onPress={() => onPick(trait)}
                variant={picked === trait ? "solid" : "outline"}
              >
                {text}
              </Button>
            );
          })}
        </View>
      </View>
    );
  }
  if (option.kind === "forced") {
    return (
      <Text style={styles.note}>
        You had no Spellcast trait, so your Spellcast Rolls use {added}&apos;s: {traitLabel(option.trait)}.
      </Text>
    );
  }
  if (option.kind !== "choose") return null;
  const choices = [
    { trait: option.original, from: subclassName(sheet.subclassId) ?? "your subclass" },
    { trait: option.added, from: added },
  ];
  return (
    <View style={styles.field}>
      <Text style={styles.label}>Spellcast trait for Spellcast Rolls</Text>
      <View accessibilityLabel="Spellcast trait for Spellcast Rolls" style={styles.chips}>
        {choices.map((c) => {
          const text = `${traitLabel(c.trait)} (${c.from})`;
          return (
            <Button
              accessibilityLabel={`Spellcast trait: ${text}${mc.spellcastTrait === c.trait ? ", chosen" : ""}`}
              key={c.trait}
              onPress={() => onPick(c.trait)}
              variant={mc.spellcastTrait === c.trait ? "solid" : "outline"}
            >
              {text}
            </Button>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    borderColor: colors.line,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: space[2],
    marginLeft: space[6],
    padding: space[3],
  },
  legend: { color: colors.ink, fontFamily: type.sans.fontFamily, fontSize: 14, fontWeight: "600" },
  label: { color: colors.body, fontFamily: type.sans.fontFamily, fontSize: 13 },
  note: { color: colors.mutedText, fontFamily: type.sans.fontFamily, fontSize: 13 },
  field: { gap: space[2] },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
});
