import { useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, Text, TextInput, View } from "react-native";

import { literalLabel, newItem, resolveNode, switchedValue, typeName, variantsOf, type FormField, type Variant } from "../../../../../../src/lib/homebrew/editor/form";
import { hasSections, namedPart, sectionsFor } from "../../../../../../src/lib/homebrew/editor/layout";
import { applyEdit, canMove, getAt } from "../../../../../../src/lib/homebrew/editor/state";
import { fieldLabel, itemNoun } from "../../../../../../src/lib/homebrew/editor/words";
import type { Path } from "../../../../../../src/lib/homebrew/effect-schema/issues";
import type { DescriptorNode } from "../../../../../../src/lib/homebrew/effect-schema/types";
import { Button } from "../../../ui/button";
import { ChoiceRow, SwitchRow } from "../../settings/controls";
import { styles } from "../styles";

import { problemsIn, useEditor, useProblem } from "./context";
import { chosenOf, fitsInline, isSimple, itemTitle, keyOf, oneOf, partText, placeOf, splitFields } from "./parts";
import { fx } from "./styles";

/** A choice of at most this many is shown as chips; a longer one opens as a list with help and search. */
const CHIPS = 6;

type Labelled = {
  label: string;
  /** The box the control stands in, said before its label by a screen reader ("Count, Value"). */
  within?: string;
  help?: string;
};

const spoken = ({ within, label }: Labelled) => (within === undefined ? label : `${within}, ${label}`);

function Problem({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={styles.error}>
      {message}
    </Text>
  );
}

function Help({ children }: { children?: string }) {
  return children ? <Text style={styles.muted}>{children}</Text> : null;
}

/** A row that opens a screen: its name, what it holds in words, and how much there is to fix inside. */
export function OpenRow({ title, text, problems = 0, onPress }: { title: string; text: string; problems?: number; onPress: () => void }) {
  const fix = problems === 0 ? "" : `${problems} to fix inside`;
  return (
    <Pressable accessibilityLabel={[title, text, fix].filter(Boolean).join(". ")} accessibilityRole="button" onPress={onPress} style={fx.link}>
      <View style={fx.linkText}>
        <Text style={styles.rowName}>{title}</Text>
        {text === "" ? null : <Text style={styles.body}>{text}</Text>}
        {fix === "" ? null : <Text style={styles.error}>{fix}</Text>}
      </View>
      <Text accessible={false} style={fx.arrow}>
        ›
      </Text>
    </Pressable>
  );
}

const readNumber = (text: string): number | null => (text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text));

/** A text or a number. What is typed stays in the box; a number that does not read is null in the draft, which the validator refuses. */
function TypedField({ path, numeric, ...labels }: Labelled & { path: Path; numeric: boolean }) {
  const { draft, readOnly, edit } = useEditor();
  const value = getAt(draft, path);
  const saved = typeof value === "string" || typeof value === "number" ? String(value) : "";
  const [typed, setTyped] = useState(saved);
  const problem = useProblem(path);
  const multiline = keyOf(path) === "text";
  return (
    <View style={styles.field}>
      <Text accessible={false} style={styles.label}>
        {labels.label}
      </Text>
      <TextInput
        accessibilityHint={[problem, labels.help].filter(Boolean).join(" ") || undefined}
        accessibilityLabel={spoken(labels)}
        accessibilityState={{ disabled: readOnly }}
        editable={!readOnly}
        keyboardType={numeric ? "numbers-and-punctuation" : "default"}
        multiline={multiline}
        onChangeText={(text) => {
          setTyped(text);
          edit({ op: "set", path, value: numeric ? readNumber(text) : text });
        }}
        style={[styles.input, multiline ? styles.multiline : null, problem === null ? null : styles.inputWrong]}
        value={numeric && readNumber(typed) === (value ?? null) ? typed : saved}
      />
      <Help>{labels.help}</Help>
      <Problem message={problem} />
    </View>
  );
}

/** The kind of a part, or a plain choice of values: chips while they are few, else a row that opens the list. */
function Choice({ node, path, label, help }: Labelled & { node: DescriptorNode; path: Path }) {
  const { draft, readOnly, edit, open } = useEditor();
  const value = getAt(draft, path);
  const variants = variantsOf(node, keyOf(path)) ?? [];
  const chosen = chosenOf(node, value, keyOf(path));
  if (variants.length > CHIPS) {
    if (readOnly) return <OpenRowClosed text={chosen?.label ?? "Not set"} title={label} />;
    return (
      <>
        <OpenRow onPress={() => open({ view: "kind", path })} text={chosen?.label ?? "Choose one"} title={label} />
        <Help>{help}</Help>
      </>
    );
  }
  return (
    <ChoiceRow
      choices={variants.map((variant) => ({ value: variant.id, label: variant.label }))}
      disabled={readOnly}
      hint={help}
      label={label}
      onChange={(id) => {
        const next = variants.find((variant) => variant.id === id);
        if (next !== undefined) edit({ op: "set", path, value: switchedValue(value, next) });
      }}
      value={chosen?.id ?? ""}
    />
  );
}

/** A long choice in a campaign that can only be read. */
function OpenRowClosed({ title, text }: { title: string; text: string }) {
  return (
    <View accessible style={styles.row}>
      <Text style={styles.label}>{title}</Text>
      <Text style={styles.body}>{text}</Text>
    </View>
  );
}

function Remove({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <View style={styles.wrap}>
      <Button accessibilityLabel={`Remove ${label}`} onPress={onPress} variant="danger">
        Remove
      </Button>
    </View>
  );
}

/** One control of its own: a text, a number, yes or no, or a choice of plain values. */
function SimpleField({ node, path, ...labels }: Labelled & { node: DescriptorNode; path: Path }) {
  const { draft, readOnly, edit } = useEditor();
  const problem = useProblem(path);
  const r = resolveNode(node);
  if (r.t === "string" || r.t === "number") return <TypedField numeric={r.t === "number"} path={path} {...labels} />;
  if (r.t === "lit") return <OpenRowClosed text={literalLabel(r.value, keyOf(path))} title={labels.label} />;
  return (
    <View style={styles.field}>
      {r.t === "boolean" ? (
        <SwitchRow checked={getAt(draft, path) === true} disabled={readOnly} hint={labels.help} label={labels.label} onChange={(value) => edit({ op: "set", path, value })} />
      ) : (
        <Choice node={node} path={path} {...labels} />
      )}
      <Problem message={problem} />
    </View>
  );
}

/** One field of an object: a control, a small part in a box, a list, or a row that opens the part's screen. */
export function Field({ node, path, onRemove, ...labels }: Labelled & { node: DescriptorNode; path: Path; onRemove?: () => void }) {
  const { draft, check, readOnly, open } = useEditor();
  const value = getAt(draft, path);
  const help = labels.help || namedPart(typeName(node))?.help;
  const remove = onRemove === undefined || readOnly ? null : <Remove label={labels.label} onPress={onRemove} />;
  const r = resolveNode(node);
  let body: ReactNode;
  if (r.t === "array") body = <ListBody help={help} label={labels.label} node={r} path={path} />;
  else if (isSimple(node)) body = <SimpleField node={node} path={path} {...labels} />;
  else if (fitsInline(node, value)) {
    body = (
      <View style={fx.box}>
        <Text style={fx.boxTitle}>{labels.label}</Text>
        <Help>{help}</Help>
        <PartBody node={node} path={path} within={spoken(labels)} />
      </View>
    );
  } else {
    body = <OpenRow onPress={() => open({ view: "part", path })} problems={problemsIn(check, path)} text={partText(node, value, keyOf(path))} title={labels.label} />;
  }
  if (remove === null) return body;
  return (
    <View style={styles.field}>
      {body}
      {remove}
    </View>
  );
}

/** A part's own controls, on its screen or in its box: a union's kind and what that kind holds, or an object's fields. */
export function PartBody({ node, path, within, hide }: { node: DescriptorNode; path: Path; within?: string; hide?: readonly string[] }) {
  const { draft } = useEditor();
  const problem = useProblem(path);
  const r = resolveNode(node);
  if (r.t === "array") return <ListBody label="" node={r} path={path} />;
  if (isSimple(node)) return <SimpleField label={fieldLabel(keyOf(path))} node={node} path={path} within={within} />;
  if (r.t === "tuple") {
    return (
      <>
        <Problem message={problem} />
        {r.of.map((item, i) => (
          <Field key={i} label={`${fieldLabel(keyOf(path))} ${i + 1}`} node={item} path={[...path, i]} />
        ))}
      </>
    );
  }
  if (r.t !== "union" && r.t !== "enum") {
    return (
      <>
        <Problem message={problem} />
        <ObjectBody hide={hide} node={node} path={path} within={within} />
      </>
    );
  }
  const chosen = chosenOf(r, getAt(draft, path), keyOf(path));
  return (
    <>
      <Choice help={chosen?.help} label={within === undefined ? "Kind" : `${within}: kind`} node={node} path={path} />
      <Problem message={problem} />
      {chosen === undefined ? null : <ChosenBody chosen={chosen} path={path} within={within} />}
    </>
  );
}

function ChosenBody({ chosen, path, within }: { chosen: Variant; path: Path; within?: string }) {
  if (chosen.shape === "literal") return null;
  if (chosen.shape === "object") return <ObjectBody node={chosen.node} path={path} within={within} />;
  if (chosen.shape === "list") return <PartBody node={chosen.node} path={path} within={within} />;
  return <SimpleField label="Value" node={chosen.node} path={path} within={within} />;
}

/** An object's fields: the ones it has, then a button for the ones it can still get. A use's stand in named sections. */
function ObjectBody({ node, path, within, hide }: { node: DescriptorNode; path: Path; within?: string; hide?: readonly string[] }) {
  const { draft, readOnly, edit, open } = useEditor();
  const { shown, absent } = splitFields(node, getAt(draft, path), hide);

  const fields = (some: readonly FormField[]) =>
    some.map((field) => (
      <Field
        help={field.help}
        key={field.key}
        label={field.label}
        node={field.node}
        onRemove={field.optional ? () => edit({ op: "unset", path: [...path, field.key] }) : undefined}
        path={[...path, field.key]}
        within={within}
      />
    ));

  const more = (some: readonly FormField[], where: string | undefined) => (
    <>
      {some.filter((field) => !field.optional).map((field) => <Missing key={field.key} label={field.label} path={[...path, field.key]} />)}
      {readOnly || some.length === 0 ? null : (
        <Button
          accessibilityLabel={where === undefined ? "Add a part" : `Add a part to ${where}`}
          onPress={() => open({ view: "field", path, keys: some.map((field) => field.key) })}
          variant="outline"
        >
          Add a part
        </Button>
      )}
    </>
  );

  if (!hasSections(typeName(node))) {
    return (
      <>
        {fields(shown)}
        {more(absent, within)}
      </>
    );
  }
  return sectionsFor([...shown, ...absent].map((field) => field.key)).map((section) => {
    const own = (field: FormField) => section.keys.includes(field.key);
    if (readOnly && !shown.some(own)) return null;
    return (
      <View key={section.id} style={fx.group}>
        <Text accessibilityRole="header" style={fx.groupTitle}>
          {section.title}
        </Text>
        {fields(shown.filter(own))}
        {more(absent.filter(own), section.title)}
      </View>
    );
  });
}

/** A required field the stored effect lacks. */
function Missing({ label, path }: { label: string; path: Path }) {
  const problem = useProblem(path);
  return <Problem message={problem === null ? null : `${label}: ${problem}`} />;
}

/** A list: each item where it stands when it is small, else as a row that opens it; order and removal by buttons. */
function ListBody({ node, path, label, help }: { node: Extract<DescriptorNode, { t: "array" }>; path: Path; label: string; help?: string }) {
  const { draft, check, readOnly, edit, open, answered } = useEditor();
  const value = getAt(draft, path);
  const items = Array.isArray(value) ? (value as readonly unknown[]) : [];
  const problem = useProblem(path);
  const key = keyOf(path);
  const noun = itemNoun(key);
  const kinds = variantsOf(node.of, key);

  function move(from: number, by: -1 | 1) {
    edit({ op: "move", path, from, to: from + by });
    AccessibilityInfo.announceForAccessibility(`Moved to ${from + by + 1} of ${items.length}`);
  }

  function add() {
    if (kinds !== null && kinds.length > 1) return open({ view: "item", path });
    const op = { op: "insert", path, index: items.length, item: newItem(node, draft) } as const;
    edit(op);
    answered([...path, items.length], applyEdit(draft, op));
  }

  return (
    <View style={styles.section}>
      {label === "" ? null : (
        <Text accessibilityRole="header" style={fx.boxTitle}>
          {label}
        </Text>
      )}
      <Help>{help}</Help>
      <Problem message={problem} />
      {items.length === 0 ? <Text style={styles.muted}>None yet.</Text> : null}
      {items.map((item, i) => {
        const at = [...path, i];
        const place = placeOf(at);
        const title = itemTitle(key, item, i);
        const inline = resolveNode(node.of).t !== "array" && fitsInline(node.of, item);
        return (
          <View key={i} style={fx.box}>
            {inline ? (
              isSimple(node.of) ? (
                <SimpleField label={title} node={node.of} path={at} />
              ) : (
                <>
                  <Text style={fx.boxTitle}>{title}</Text>
                  <PartBody node={node.of} path={at} within={place} />
                </>
              )
            ) : (
              <OpenRow onPress={() => open({ view: "part", path: at })} problems={problemsIn(check, at)} text={partText(node.of, item, key)} title={title} />
            )}
            {readOnly ? null : (
              <View style={styles.wrap}>
                <Button accessibilityLabel={`Move ${place} up`} disabled={!canMove(i, -1, items.length)} onPress={() => move(i, -1)} variant="outline">
                  Up
                </Button>
                <Button accessibilityLabel={`Move ${place} down`} disabled={!canMove(i, 1, items.length)} onPress={() => move(i, 1)} variant="outline">
                  Down
                </Button>
                <Button accessibilityLabel={`Duplicate ${place}`} onPress={() => edit({ op: "duplicate", path, index: i })} variant="outline">
                  Copy
                </Button>
                <Button accessibilityLabel={`Remove ${place}`} onPress={() => edit({ op: "remove", path, index: i })} variant="danger">
                  Remove
                </Button>
              </View>
            )}
          </View>
        );
      })}
      {readOnly ? null : (
        <Button accessibilityLabel={label === "" ? undefined : `Add ${oneOf(noun)} to ${label}`} onPress={add} variant="outline">
          {`Add ${oneOf(noun)}`}
        </Button>
      )}
    </View>
  );
}
