import { Empty } from "../../ui/empty";

import { AdversaryEntry } from "./adversary-entry";
import { CardEditor } from "./card-editor";
import { CopyFromBook } from "./copy";
import { FeatureEditor } from "./feature-editor";
import { HomebrewRoute } from "./gate";
import { ItemEditor } from "./item-editor";
import { Library } from "./library";
import { NewEntry } from "./new";
import { readType, type MadeHere } from "./types";

/** The Homebrew routes (GM and co-GMs, plan homebrew PH1). Each one is guarded on its own: any can be a deep link. */

export function HomebrewScreen() {
  return (
    <HomebrewRoute>
      <Library />
    </HomebrewRoute>
  );
}

/** The type of a copy or new route; adversaries are made on their own page. */
function madeHere(param: string): MadeHere | null {
  const type = readType(param);
  return type === "adversary" ? null : type;
}

export function CopyScreen({ type }: { type: string }) {
  const known = madeHere(type);
  return <HomebrewRoute>{known === null ? <Empty title="Not found" /> : <CopyFromBook type={known} />}</HomebrewRoute>;
}

export function NewScreen({ type }: { type: string }) {
  const known = madeHere(type);
  return <HomebrewRoute>{known === null ? <Empty title="Not found" /> : <NewEntry type={known} />}</HomebrewRoute>;
}

export function EntryScreen({ type, entryId }: { type: string; entryId: string }) {
  return (
    <HomebrewRoute>
      <Entry entryId={entryId} type={type} />
    </HomebrewRoute>
  );
}

function Entry({ type, entryId }: { type: string; entryId: string }) {
  switch (readType(type)) {
    case "card":
      return <CardEditor entryId={entryId} />;
    case "feature":
      return <FeatureEditor entryId={entryId} />;
    case "item":
      return <ItemEditor entryId={entryId} />;
    case "adversary":
      return <AdversaryEntry entryId={entryId} />;
    case null:
      return <Empty title="Not found" />;
  }
}
