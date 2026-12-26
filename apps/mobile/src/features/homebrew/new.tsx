import { useState, type ReactNode } from "react";
import { Text } from "react-native";

import type { HomebrewItemKind } from "../../../../../src/lib/homebrew/types";
import { api } from "../../convex";
import { Button } from "../../ui/button";
import { ChoiceRow } from "../settings/controls";
import { useIntent } from "../sheet/intent";

import { useOpenMade } from "./copy";
import type { Form } from "./draft";
import { PrintedFields } from "./fields";
import { useAccess } from "./gate";
import { FormScroll } from "./keyboard";
import { WriteNotice } from "./notices";
import {
  BLANK_CARD,
  BLANK_FEATURE,
  BLANK_ITEM,
  CARD_FIELDS,
  isComplete,
  ITEM_FIELDS,
  ITEM_KINDS,
  itemForm,
  NEW_FEATURE_FIELDS,
  newFeature,
  printedCard,
  printedItem,
  type FieldSpec,
} from "./specs";
import { styles } from "./styles";
import type { MadeHere } from "./types";

/** An entry from scratch: it sits beside the book and has no effects until it is given some. */
export function NewEntry({ type }: { type: MadeHere }) {
  if (type === "card") return <NewCard />;
  if (type === "feature") return <NewFeature />;
  return <NewItem />;
}

/** The form all three share. What is typed stays until the entry exists, whatever happens to the write. */
function NewForm({
  title,
  intro,
  specs,
  blank,
  form,
  onChange,
  write,
  onCreate,
  children,
}: {
  title: string;
  intro: string;
  specs: readonly FieldSpec[];
  blank: Form;
  form: Form;
  onChange: (form: Form) => void;
  write: { error: string | null; pending: boolean };
  onCreate: () => Promise<void>;
  children?: ReactNode;
}) {
  const { writes, readOnly } = useAccess();
  const typed = specs.some((spec) => form[spec.key] !== blank[spec.key]);
  return (
    <FormScroll>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={styles.body}>{intro}</Text>
      {children}
      <PrintedFields onChange={(key, value) => onChange({ ...form, [key]: value })} readOnly={readOnly} specs={specs} values={form} />
      <WriteNotice typed={typed} writer={write} />
      <Button disabled={!writes || readOnly || write.pending || !isComplete(specs, form)} onPress={() => void onCreate()}>
        {write.pending ? "Creating…" : "Create"}
      </Button>
    </FormScroll>
  );
}

function NewCard() {
  const { campaignId } = useAccess();
  const create = useIntent(api.homebrewCards.createNew);
  const open = useOpenMade("card");
  const [form, setForm] = useState(BLANK_CARD);

  async function make() {
    const made = await create.fire({ campaignId, ...printedCard(form) });
    if (made) open(made.entryId);
  }

  return (
    <NewForm
      blank={BLANK_CARD}
      form={form}
      intro="A new card sits beside the book’s. Without effects it shows its text and is used out of combat."
      onChange={setForm}
      onCreate={make}
      specs={CARD_FIELDS}
      title="New domain card"
      write={create}
    />
  );
}

function NewFeature() {
  const { campaignId } = useAccess();
  const create = useIntent(api.homebrewFeatures.createNew);
  const open = useOpenMade("feature");
  const [form, setForm] = useState(BLANK_FEATURE);

  async function make() {
    const made = await create.fire({ campaignId, ...newFeature(form) });
    if (made) open(made.entryId);
  }

  return (
    <NewForm
      blank={BLANK_FEATURE}
      form={form}
      intro="A new feature sits beside the book’s. Give it to characters once it is made. Without effects it shows its text."
      onChange={setForm}
      onCreate={make}
      specs={NEW_FEATURE_FIELDS}
      title="New feature"
      write={create}
    />
  );
}

function NewItem() {
  const { campaignId } = useAccess();
  const create = useIntent(api.homebrewItems.createNew);
  const open = useOpenMade("item");
  const [kind, setKind] = useState<HomebrewItemKind>("weapon");
  // One form per kind, so looking at another kind loses nothing that was typed.
  const [forms, setForms] = useState<Partial<Record<HomebrewItemKind, Form>>>({});
  const blank = itemForm(BLANK_ITEM[kind]);
  const form = forms[kind] ?? blank;

  async function make() {
    const made = await create.fire({ campaignId, item: printedItem(kind, form) });
    if (made) open(made.entryId);
  }

  return (
    <NewForm
      blank={blank}
      form={form}
      intro="A new item sits beside the book’s. Weapons and armor are equipped on the sheet; loot and consumables are carried."
      onChange={(next) => setForms((current) => ({ ...current, [kind]: next }))}
      onCreate={make}
      specs={ITEM_FIELDS[kind]}
      title="New item"
      write={create}
    >
      <ChoiceRow choices={ITEM_KINDS} label="Kind of item" onChange={setKind} value={kind} />
    </NewForm>
  );
}
