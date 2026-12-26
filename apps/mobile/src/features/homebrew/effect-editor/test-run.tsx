import { useState } from "react";
import { Text, View } from "react-native";

import { parseDice, SAMPLE_DICE } from "../../../../../../src/lib/homebrew/editor/sample-dice";
import type { Draft } from "../../../../../../src/lib/homebrew/editor/state";
import type { TestRunResult, TestRunUse } from "../../../../../../src/lib/homebrew/editor/test-run";
import type { EffectKind } from "../../../../../../src/lib/homebrew/effect-schema/types";
import { Button } from "../../../ui/button";
import { TextField } from "../fields";
import { styles } from "../styles";

import { fx } from "./styles";

/** The runners are large: they are read on the first run, not with the editor (as in ui/query-boundary.tsx). */
function runners() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("../../../../../../src/lib/homebrew/editor/test-run") as typeof import("../../../../../../src/lib/homebrew/editor/test-run");
}

/** Runs the draft with sample dice on sample creatures and says what the engine would do. Nothing is saved. */
export function TestRun({ kind, draft, valid }: { kind: EffectKind; draft: Draft; valid: boolean }) {
  const [typed, setTyped] = useState(SAMPLE_DICE.join(", "));
  const [result, setResult] = useState<TestRunResult | null>(null);
  const dice = parseDice(typed);
  return (
    <>
      <Text style={styles.body}>
        Runs each use once: a level 5 character (Hope 4, Proficiency 2, Spellcast 2), one adversary (Difficulty 12) and one ally. Nothing is saved.
      </Text>
      <TextField label="Sample dice, in the order they come up" onChange={setTyped} problem={dice.ok ? null : dice.message} value={typed} />
      {valid ? null : <Text style={styles.error}>Fix the effect before a test run.</Text>}
      <Button disabled={!valid || !dice.ok} onPress={() => setResult(dice.ok ? runners().testRun(kind, draft, { dice: dice.dice }) : null)}>
        Run it
      </Button>
      {result === null ? null : (
        <View accessibilityLiveRegion="polite" style={styles.section}>
          {!result.ok ? <Text style={styles.error}>{result.reason}</Text> : null}
          {result.ok && result.uses.length === 0 ? <Text style={styles.body}>There are no uses to run.</Text> : null}
          {result.ok ? result.uses.map((use, i) => <UseRun key={i} use={use} />) : null}
        </View>
      )}
    </>
  );
}

function UseRun({ use }: { use: TestRunUse }) {
  return (
    <View style={fx.box}>
      <Text accessibilityRole="header" style={fx.boxTitle}>
        {use.name}
      </Text>
      {use.refusal === undefined ? null : <Text style={styles.error}>Would not run. {use.refusal}</Text>}
      {use.ok && use.lines.length + use.manual.length === 0 ? <Text style={styles.body}>Nothing happens at once (an always-on or waiting effect).</Text> : null}
      {use.lines.map((line, i) => (
        <Text key={i} style={styles.body}>
          {i + 1}. {line}
        </Text>
      ))}
      {use.manual.length === 0 ? null : <Text style={fx.boxTitle}>Left to the GM and the table</Text>}
      {use.manual.map((line, i) => (
        <Text key={i} style={styles.body}>
          {line}
        </Text>
      ))}
    </View>
  );
}
