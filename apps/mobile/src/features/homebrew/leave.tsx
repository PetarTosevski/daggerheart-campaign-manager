import { usePreventRemove } from "expo-router";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";

import { Button } from "../../ui/button";
import { Sheet } from "../../ui/sheet";

import { styles } from "./styles";

type Report = (what: string, unsaved: boolean) => void;

const UnsavedContext = createContext<Report>(() => undefined);

/** Tells the entry's `LeaveGuard` that a part of the screen (`what`, in words) holds unsaved changes. */
export function useUnsaved(what: string, unsaved: boolean): void {
  const report = useContext(UnsavedContext);
  useEffect(() => {
    report(what, unsaved);
    return () => report(what, false);
  }, [report, what, unsaved]);
}

/**
 * Around an editor's screen: while it holds unsaved changes, leaving asks first (back button, swipe, link). `unsaved`
 * names what the screen itself holds; parts inside it report their own with `useUnsaved`.
 */
export function LeaveGuard({ unsaved, children }: { unsaved: string | null; children: ReactNode }) {
  const [reported, setReported] = useState<readonly string[]>([]);
  const report = useCallback<Report>((what, held) => {
    setReported((current) => {
      if (current.includes(what) === held) return current;
      return held ? [...current, what] : current.filter((part) => part !== what);
    });
  }, []);
  const parts = unsaved === null ? reported : [unsaved, ...reported];
  return (
    <UnsavedContext.Provider value={report}>
      {children}
      {parts.length > 0 ? <AskBeforeLeaving parts={parts} /> : null}
    </UnsavedContext.Provider>
  );
}

function AskBeforeLeaving({ parts }: { parts: readonly string[] }) {
  // The blocked way out, to be taken again once the GM says so.
  const [blocked, setBlocked] = useState<{ repeat: () => void } | null>(null);
  const [leaving, setLeaving] = useState(false);
  usePreventRemove(!leaving, ({ repeat }) => setBlocked({ repeat }));

  function leave() {
    setLeaving(true);
    setBlocked(null);
    blocked?.repeat();
  }

  return (
    <Sheet onClose={() => setBlocked(null)} open={blocked !== null} title="Unsaved changes">
      <Text style={styles.body}>Your changes to the {parts.join(" and the ")} are not saved. If you leave now, they are lost.</Text>
      <View style={styles.wrap}>
        <Button onPress={() => setBlocked(null)}>Keep editing</Button>
        <Button onPress={leave} variant="danger">
          Leave without saving
        </Button>
      </View>
    </Sheet>
  );
}
