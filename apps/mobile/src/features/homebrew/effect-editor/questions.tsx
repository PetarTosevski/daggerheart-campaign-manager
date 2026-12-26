import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { defaultValue, newItem, resolveNode, switchedValue, variantsOf } from "../../../../../../src/lib/homebrew/editor/form";
import { STARTERS, starterUse } from "../../../../../../src/lib/homebrew/editor/starters";
import { applyEdit, getAt, type EditOp } from "../../../../../../src/lib/homebrew/editor/state";
import type { Path } from "../../../../../../src/lib/homebrew/effect-schema/issues";
import { TextField } from "../fields";
import { styles } from "../styles";

import { useEditor, type Screen } from "./context";
import { chosenOf, keyOf, nodeAt, splitFields } from "./parts";
import { fx } from "./styles";

/** A longer list than this can be searched. */
const SEARCHED = 10;

type Option = { id: string; label: string; help: string; op: EditOp; at: Path };

/** The answers of a question screen, each with the edit it makes and the part that edit makes or changes. */
function useOptions(screen: Screen): { options: Option[]; chosen: string | undefined } {
  const { root, draft } = useEditor();
  const { path } = screen;
  const node = nodeAt(root, draft, path);
  const value = getAt(draft, path);
  const length = Array.isArray(value) ? value.length : 0;
  const at = [...path, length];
  if (screen.view === "start") {
    return {
      chosen: undefined,
      options: STARTERS.map(({ id, label, help }) => ({ id, label, help, at, op: { op: "insert", path, index: length, item: starterUse(id, draft) } })),
    };
  }
  if (node === undefined) return { options: [], chosen: undefined };
  if (screen.view === "field") {
    const fields = objectFields(node, value).filter((field) => screen.keys.includes(field.key));
    return {
      chosen: undefined,
      options: fields.map(({ key, label, help, node: type }) => ({ id: key, label, help, at: [...path, key], op: { op: "set", path: [...path, key], value: defaultValue(type) } })),
    };
  }
  if (screen.view === "item") {
    const list = resolveNode(node);
    const kinds = list.t === "array" ? (variantsOf(list.of, keyOf(path)) ?? []) : [];
    return {
      chosen: undefined,
      options: kinds.map((kind) => ({ id: kind.id, label: kind.label, help: kind.help, at, op: { op: "insert", path, index: length, item: newItem(node, draft, kind) } })),
    };
  }
  const kinds = variantsOf(node, keyOf(path)) ?? [];
  return {
    chosen: chosenOf(node, value, keyOf(path))?.id,
    options: kinds.map((kind) => ({ id: kind.id, label: kind.label, help: kind.help, at: path, op: { op: "set", path, value: switchedValue(value, kind) } })),
  };
}

/** The fields the object at a path can still get, whether the path names it or a union that holds it now. */
function objectFields(node: Parameters<typeof splitFields>[0], value: unknown) {
  return splitFields(chosenOf(node, value)?.node ?? node, value).absent;
}

/** A question as a list of answers, each with its help. Choosing the current one changes nothing. */
export function Question({ screen }: { screen: Screen }) {
  const { draft, edit, answered } = useEditor();
  const { options, chosen } = useOptions(screen);
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const found = wanted === "" ? options : options.filter(({ label, help }) => `${label} ${help}`.toLowerCase().includes(wanted));

  function choose({ id, op, at }: Option) {
    if (id === chosen) return answered(at, draft);
    edit(op);
    answered(at, applyEdit(draft, op));
  }

  return (
    <>
      {options.length > SEARCHED ? <TextField label="Search" onChange={setSearch} value={search} /> : null}
      {found.length === 0 ? <Text style={styles.muted}>Nothing matches.</Text> : null}
      <View style={styles.section}>
        {found.map((option) => (
          <Pressable
            accessibilityHint={option.help === "" ? undefined : option.help}
            accessibilityLabel={option.label}
            accessibilityRole="button"
            accessibilityState={{ selected: option.id === chosen }}
            key={option.id}
            onPress={() => choose(option)}
            style={[fx.option, option.id === chosen ? fx.optionOn : null]}
          >
            <Text style={styles.rowName}>{option.label}</Text>
            {option.help === "" ? null : <Text style={styles.muted}>{option.help}</Text>}
          </Pressable>
        ))}
      </View>
    </>
  );
}
