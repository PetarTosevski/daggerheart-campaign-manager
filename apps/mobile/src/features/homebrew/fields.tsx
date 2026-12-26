import type { ReactNode } from "react";
import { Text, TextInput, View } from "react-native";

import { ChoiceRow } from "../settings/controls";

import type { Form } from "./draft";
import type { FieldSpec } from "./specs";
import { styles } from "./styles";

/** A labelled text input; `problem` is read out with the field and shown under it. */
export function TextField({
  label,
  value,
  onChange,
  multiline = false,
  numeric = false,
  readOnly = false,
  problem = null,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  numeric?: boolean;
  readOnly?: boolean;
  problem?: string | null;
}) {
  return (
    <View style={styles.field}>
      <Text accessible={false} style={styles.label}>
        {label}
      </Text>
      <TextInput
        accessibilityHint={problem ?? undefined}
        accessibilityLabel={label}
        accessibilityState={{ disabled: readOnly }}
        editable={!readOnly}
        keyboardType={numeric ? "number-pad" : "default"}
        multiline={multiline}
        onChangeText={onChange}
        style={[styles.input, multiline ? styles.multiline : null, problem === null ? null : styles.inputWrong]}
        value={value}
      />
      {problem === null ? null : (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {problem}
        </Text>
      )}
    </View>
  );
}

/** The printed fields of an entry; `after` puts something right under a field (its conflict). */
export function PrintedFields({
  specs,
  values,
  onChange,
  readOnly = false,
  after,
}: {
  specs: readonly FieldSpec[];
  values: Form;
  onChange: (key: string, value: string) => void;
  readOnly?: boolean;
  after?: (spec: FieldSpec) => ReactNode;
}) {
  return (
    <>
      {specs.map((spec) => (
        <View key={spec.key} style={styles.section}>
          {spec.kind === "choice" ? (
            <ChoiceRow choices={spec.choices} disabled={readOnly} label={spec.label} onChange={(value) => onChange(spec.key, value)} value={values[spec.key]} />
          ) : (
            <TextField
              label={spec.label}
              multiline={spec.kind === "text" && spec.multiline === true}
              numeric={spec.kind === "number"}
              onChange={(value) => onChange(spec.key, value)}
              problem={spec.kind === "text" ? (spec.problem?.(values[spec.key]) ?? null) : null}
              readOnly={readOnly}
              value={values[spec.key]}
            />
          )}
          {after?.(spec)}
        </View>
      ))}
    </>
  );
}
