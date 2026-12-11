"use client";

import "./downtime.css";

import { useQuery } from "convex/react";
import { Component, type ReactNode } from "react";

import { RestPicker } from "@/components/party/rest";
import { SheetBox } from "@/components/party/sheet-ui";
import { frameRestMoves } from "@/lib/domain/rest/frame-hooks";
import type { RestKind, RestMove } from "@/lib/domain/rest/moves";

import { api } from "../../../../../../../../convex/_generated/api";
import { useCampaign } from "../../../campaign-shell";
import { useSheet } from "../sheet-context";

// Downtime box of page 1 (board: Party.dc.html "Downtime"): the rest picker on top while the GM has a rest open,
// then the board's SHORT REST / LONG REST reference text, with the moves this character picked highlighted. Below them,
// the frame and class moves this character can take on either rest (bead dcm-bxp.40, user 2026-10-30): the book's
// move text with its page, only in that frame's campaigns / for characters who have the move (`frameRestMoves`).

type Entry = { name: string; text: string; moves: readonly RestMove[] };

const REFERENCE: Record<RestKind, { head: string; intro: string; entries: readonly Entry[] }> = {
  short: {
    head: "SHORT REST",
    intro:
      "Each player may swap any number of domain cards in their Loadout for domain cards in their Vault, then choose two options below (or choose the same move twice). The GM gains 1d4 Fear and may tick a long-term countdown.",
    entries: [
      {
        name: "Tend to Wounds",
        text: "Describe how you hastily patch yourself up, then clear a number of Hit Points equal to 1d4 + your tier. You can do this to an ally instead.",
        moves: ["tendToWounds"],
      },
      {
        name: "Clear Stress",
        text: "Describe how you blow off steam or pull yourself together, then clear a number of Stress equal to 1d4 + your tier.",
        moves: ["clearStress"],
      },
      {
        name: "Repair Armor",
        text: "Describe how you quickly repair your armor, then clear a number of Armor Slots equal to 1d4 + your tier. You can do this to an ally’s armor instead.",
        moves: ["repairArmor"],
      },
      {
        name: "Prepare",
        text: "Describe how you prepare yourself for the path ahead, then gain a Hope. If you choose to Prepare with one or more members of your party, you each gain 2 Hope.",
        moves: ["prepare", "prepareTogether"],
      },
    ],
  },
  long: {
    head: "LONG REST",
    intro:
      "Each player can swap any domain cards in their loadout for cards in their vault, then can choose two of the following moves (or choose the same move twice). The GM gains 1d4 + the number of players Fear and may tick a long-term countdown.",
    entries: [
      { name: "Tend to All Wounds", text: "Describe how you patch yourself up, then clear all Hit Points. You can do this to an ally instead.", moves: ["tendToAllWounds"] },
      { name: "Clear All Stress", text: "Describe how you blow off steam or pull yourself together, then clear all Stress.", moves: ["clearAllStress"] },
      {
        name: "Repair All Armor",
        text: "Describe how you spend time repairing your armor, then clear all Armor Slots. You can do this to an ally’s armor instead.",
        moves: ["repairAllArmor"],
      },
      {
        name: "Prepare",
        text: "Describe how you prepare for the next day’s adventure, then gain a Hope. If you choose to Prepare with one or more members of your party, you each gain 2 Hope.",
        moves: ["prepare", "prepareTogether"],
      },
      { name: "Work on a Project", text: "Establish or continue work on a project.", moves: ["workOnProject"] },
    ],
  },
};

/** The frame and class moves of either rest, in the book's words with the page (bead dcm-bxp.40). */
const EXTRA_REFERENCE: Partial<Record<RestMove, Entry>> = {
  makeAFeast: {
    name: "Make a Feast",
    text: "When they choose this move, the PCs can contribute any ingredients they’re carrying to the party’s collective meal and gain the benefits of the resulting feast. (CB 278)",
    moves: ["makeAFeast"],
  },
  keepWatch: {
    name: "Keep Watch",
    text: "Describe how you stay vigilant against what lurks beyond your camp. When the GM makes a Lurking Darkness roll at the end of downtime, you roll your Hope Die and choose whether to replace their roll with yours. If multiple players choose this move, you can take the highest die roll. (CB 289)",
    moves: ["keepWatch"],
  },
  tribute: {
    name: "Tribute",
    text: "You can use a downtime move to show tribute to your patron. Describe how and gain Favor equal to your Spellcast trait. (HF 14)",
    moves: ["tribute"],
  },
  haltLycanthropy: {
    name: "Halt lycanthropy",
    text: "The Lycanthropy Countdown (6) “ticks down each time the PC takes a rest without using a downtime move to halt their lycanthropy’s progression. When it triggers, the PC gains the Werewolf transformation.” (HF 153)",
    moves: ["haltLycanthropy"],
  },
};

/**
 * The board's reference text; `picked` (the open rest's kind and this character's saved moves) highlights entries.
 * `extra` lists the frame and class moves this character has (`EXTRA_REFERENCE`), under "SHORT OR LONG REST".
 */
export function RestReference({ picked, extra = [] }: { picked?: { kind: RestKind; moves: readonly RestMove[] }; extra?: readonly RestMove[] }) {
  const extraEntries = extra.flatMap((m) => EXTRA_REFERENCE[m] ?? []);
  const entry = (e: Entry, times: number) => (
    <span key={e.name} className={times > 0 ? "dt-entry dt-picked" : "dt-entry"}>
      <strong>{e.name}:</strong> {e.text}
      {times > 0 ? <span className="dt-tag">{times > 1 ? `Picked ×${times}` : "Picked"}</span> : null}
    </span>
  );
  const count = (e: Entry) => (picked ? picked.moves.filter((m) => e.moves.includes(m)).length : 0);
  return (
    <div className="sh-small dt-ref">
      {(["short", "long"] as const).map((kind) => (
        <div key={kind} className="dt-block">
          <strong className="dt-head">{REFERENCE[kind].head}</strong>
          <span>{REFERENCE[kind].intro}</span>
          {REFERENCE[kind].entries.map((e) => entry(e, picked?.kind === kind ? count(e) : 0))}
        </div>
      ))}
      {extraEntries.length > 0 ? (
        <div className="dt-block">
          <strong className="dt-head">SHORT OR LONG REST</strong>
          {extraEntries.map((e) => entry(e, count(e)))}
        </div>
      ) : null}
    </div>
  );
}

/** The frame and class moves this character can take (as `restMovesFor` on the server) that have reference text. */
function useExtraMoves(): RestMove[] {
  const campaign = useCampaign();
  const { sheet } = useSheet();
  const warlock = [sheet.classId, sheet.multiclass?.classId].includes("warlock") && campaign.options.hopeAndFear;
  const { extra } = frameRestMoves({ frameId: campaign.frameId, transformations: campaign.options.transformations, warlock });
  return extra.filter((m) => m in EXTRA_REFERENCE);
}

/** The reference text with this character's picks from the open rest. */
function LiveRestReference({ extra }: { extra: readonly RestMove[] }) {
  const { slot } = useSheet();
  const state = useQuery(api.restsReads.current, { campaignId: slot.campaignId });
  const open = state?.open ?? null;
  const choice = open?.choices.find((c) => c.characterId === slot.character._id);
  return <RestReference extra={extra} picked={open && choice ? { kind: open.kind, moves: choice.moves.map((m) => m.move) } : undefined} />;
}

/** If the rest query fails, the reference text still shows, without highlights (CL1). */
class ReferenceBoundary extends Component<{ extra: readonly RestMove[]; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? <RestReference extra={this.props.extra} /> : this.props.children;
  }
}

export function DowntimeBox() {
  const { slot } = useSheet();
  const extra = useExtraMoves();
  return (
    <SheetBox title="Downtime">
      <RestPicker {...slot} />
      <ReferenceBoundary extra={extra}>
        <LiveRestReference extra={extra} />
      </ReferenceBoundary>
    </SheetBox>
  );
}
