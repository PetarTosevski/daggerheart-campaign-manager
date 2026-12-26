import { createContext, useContext, useState } from "react";
import { Text, TextInput, View } from "react-native";

import { advStyles } from "./styles";

/** Nothing in the form can change: a write is on its way, or the campaign is read-only. */
export const LockedContext = createContext(false);

export function useLocked(): boolean {
  return useContext(LockedContext);
}

function readNumber(raw: string, optional: boolean): number | null {
  const trimmed = raw.trim();
  if (trimmed === "" && optional) return null;
  return /^-?\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/** A whole-number field. Text that is no number is NaN, which `validateCustom` refuses by name; `optional`: empty is None. */
export function NumberField({
  label,
  value,
  optional = false,
  onChange,
}: {
  label: string;
  value: number | null;
  optional?: boolean;
  onChange: (value: number | null) => void;
}) {
  const locked = useLocked();
  const shown = value === null || Number.isNaN(value) ? "" : String(value);
  const [text, setText] = useState(shown);
  return (
    <View style={advStyles.grow}>
      <Text accessible={false} style={advStyles.label}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityState={{ disabled: locked }}
        editable={!locked}
        keyboardType="numbers-and-punctuation"
        onChangeText={(next) => {
          setText(next);
          onChange(readNumber(next, optional));
        }}
        style={advStyles.input}
        // A value set from elsewhere (improvised statistics, another GM) shows instead of the typed text.
        value={Object.is(readNumber(text, optional), value) ? text : shown}
      />
    </View>
  );
}

/**
 * An attack modifier or a countdown: a number, or its printed text ("+2d4", "Countdown (Loop 1d6)"). `parse` is the
 * field's shared reader (src/lib/adversaries/custom.ts): what it reads as a number is kept as one, anything else stays as
 * typed until `validateCustom` checks and tidies it on Save. `empty` is what no text means; the keyboard follows the
 * first value.
 */
export function NumberOrTextField<E extends 0 | null>({
  label,
  value,
  empty,
  parse,
  onChange,
}: {
  label: string;
  value: number | string | E;
  empty: E;
  parse: (text: string) => number | string | null;
  onChange: (value: number | string | E) => void;
}) {
  const locked = useLocked();
  const read = (raw: string): number | string | E => {
    const trimmed = raw.trim();
    if (trimmed === "") return empty;
    const stored = parse(trimmed);
    return typeof stored === "number" ? stored : trimmed;
  };
  const [text, setText] = useState(value === null ? "" : String(value));
  const [keyboard] = useState<"default" | "numbers-and-punctuation">(typeof value === "string" ? "default" : "numbers-and-punctuation");
  return (
    <View style={advStyles.grow}>
      <Text accessible={false} style={advStyles.label}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityState={{ disabled: locked }}
        autoCorrect={false}
        editable={!locked}
        keyboardType={keyboard}
        onChangeText={(next) => {
          setText(next);
          onChange(read(next));
        }}
        style={advStyles.input}
        // A value set from elsewhere (improvised statistics) shows instead of the typed text.
        value={read(text) === value ? text : String(value ?? "")}
      />
    </View>
  );
}

export function TextField({ label, value, onChange, multiline = false }: { label: string; value: string; onChange: (value: string) => void; multiline?: boolean }) {
  const locked = useLocked();
  return (
    <View style={advStyles.section}>
      <Text accessible={false} style={advStyles.label}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityState={{ disabled: locked }}
        editable={!locked}
        multiline={multiline}
        onChangeText={onChange}
        style={[advStyles.input, multiline ? advStyles.textarea : null]}
        value={value}
      />
    </View>
  );
}
