import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Modal, Platform, ScrollView, Text, TextInput, useWindowDimensions, View, type HostInstance, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { parsePath, type DraftCheck } from "../../../../../../src/lib/homebrew/editor/check";
import { formGaps } from "../../../../../../src/lib/homebrew/editor/form";
import { getAt, type Draft, type EditOp } from "../../../../../../src/lib/homebrew/editor/state";
import { fieldLabel, itemNoun } from "../../../../../../src/lib/homebrew/editor/words";
import { formatPath, type Path } from "../../../../../../src/lib/homebrew/effect-schema/issues";
import type { DescriptorNode, EffectKind } from "../../../../../../src/lib/homebrew/effect-schema/types";
import { useDuration } from "../../../theme/motion";
import { hit, space } from "../../../theme/spacing";
import { Button } from "../../../ui/button";
import { styles } from "../styles";

import { EditorContext, type Screen } from "./context";
import { OpenRow, PartBody } from "./fields";
import { Issues } from "./issues";
import { isScreen, keyOf, nodeAt, oneOf, partText, partTitle, placeOf, screensTo } from "./parts";
import { Question } from "./questions";
import { fx } from "./styles";
import { TestRun } from "./test-run";

/** The effect as the forms edit it: the vocabulary, the draft, and where the entry stands in it. */
export type Editing = {
  kind: EffectKind;
  root: DescriptorNode;
  /** The entry's path in the draft: `[]`, or `[0]` for an adversary feature's (the vocabulary's root is a list). */
  base: Path;
  hide: readonly string[];
  draft: Draft;
  check: DraftCheck;
};

const keyOfScreen = (screen: Screen) => `${screen.view}:${formatPath(screen.path)}`;

/**
 * The effect's forms over the entry's screen, one part at a time: the entry, a use, a step, a part of it, or a question
 * about one. Back (the button or Android's) goes to the screen before, at the place it was left. The draft lives with the
 * caller, so closing loses nothing. `at`: the part to open first.
 */
export function EffectForms({
  editing,
  title,
  at,
  readOnly,
  unsaved,
  onEdit,
  onClose,
}: {
  editing: Editing;
  title: string;
  at?: Path;
  readOnly: boolean;
  /** What happens to the changes, said on the first screen ("Not saved yet…"), or null when there are none. */
  unsaved: string | null;
  onEdit: (op: EditOp) => void;
  onClose: () => void;
}) {
  const { kind, root, base, hide, draft, check } = editing;
  const insets = useSafeAreaInsets();
  const motion = useDuration();
  const toScreens = (path: Path): Screen[] => screensTo(root, draft, base, path).map((part) => ({ view: "part", path: part }));
  const [opened, setOpened] = useState<readonly Screen[]>(() => toScreens(at ?? base));
  // Where each screen was scrolled to when it was left.
  const [offsets] = useState(() => new Map<string, number>());

  // Another GM's save can take the part on screen away while nothing is being edited: go back as far as needed.
  const gone = opened.findIndex((screen) => screen.path.length > base.length && nodeAt(root, draft, screen.path) === undefined);
  const screens = gone === -1 ? opened : opened.slice(0, gone);
  const screen: Screen = screens[screens.length - 1] ?? { view: "part", path: base };
  const before = screens[screens.length - 2];
  const depth = screens.length;

  const back = () => (depth <= 1 ? onClose() : setOpened(screens.slice(0, -1)));

  function open(next: Screen) {
    offsets.delete(keyOfScreen(next));
    setOpened([...screens, next]);
  }

  function answered(path: Path, made: Draft) {
    const from = screen.view === "part" ? screens : screens.slice(0, -1);
    const top = from[from.length - 1];
    const next: Screen = { view: "part", path };
    const already = top !== undefined && keyOfScreen(top) === keyOfScreen(next);
    if (already || !isScreen(root, made, path)) return setOpened(from);
    offsets.delete(keyOfScreen(next));
    setOpened([...from, next]);
  }

  const heading = (at: Screen): string => {
    if (at.view === "part") return at.path.length === base.length ? title : partTitle(draft, at.path);
    if (at.view === "test") return "Try it";
    if (at.view === "start") return "Add a starting use";
    if (at.view === "field") return "Add a part";
    if (at.view === "item") return `Add ${oneOf(itemNoun(keyOf(at.path)))}`;
    return `Kind of ${typeof at.path[at.path.length - 1] === "number" ? placeOf(at.path) : fieldLabel(keyOf(at.path))}`;
  };

  const node = nodeAt(root, draft, screen.path);
  const isEntry = screen.path.length === base.length;
  const place = isEntry ? "" : placeOf(screen.path);

  let body: ReactNode;
  if (screen.view === "test") body = <TestRun draft={draft} kind={kind} valid={check.ok} />;
  else if (screen.view !== "part") body = <Question screen={screen} />;
  else if (node === undefined) body = null;
  else if (!isEntry) {
    body = (
      <>
        <Text accessibilityLiveRegion="polite" style={styles.body}>
          {partText(node, getAt(draft, screen.path), keyOf(screen.path))}
        </Text>
        <PartBody node={node} path={screen.path} />
      </>
    );
  } else {
    const uses = [...base, "uses"];
    body = (
      <>
        {unsaved === null ? null : <Text style={styles.noticeText}>{unsaved}</Text>}
        <PartBody hide={hide} node={node} path={base} />
        {readOnly || kind === "adversary" || !Array.isArray(getAt(draft, uses)) ? null : (
          <Button onPress={() => open({ view: "start", path: uses })} variant="outline">
            Add a starting use
          </Button>
        )}
        {check.ok ? null : <Unshown base={base} draft={draft} onRemove={(path) => onEdit({ op: "unset", path })} readOnly={readOnly} root={root} />}
        <Issues base={base} check={check} draft={draft} onOpen={(path) => setOpened(toScreens(path))} />
        {readOnly ? null : <OpenRow onPress={() => open({ view: "test", path: base })} text="Run it with sample dice before saving." title="Try it" />}
      </>
    );
  }

  return (
    <Modal
      animationType={motion.sheet === 0 ? "none" : "slide"}
      navigationBarTranslucent
      onRequestClose={back}
      presentationStyle="fullScreen"
      statusBarTranslucent
      visible
    >
      <View style={[fx.screen, { paddingBottom: insets.bottom, paddingTop: insets.top }]} testID="effect-forms">
        <View style={fx.header}>
          <Button accessibilityLabel={before === undefined ? "Done with the effect" : `Back to ${heading(before)}`} onPress={back} variant="outline">
            {before === undefined ? "Done" : "‹ Back"}
          </Button>
          {depth > 2 ? (
            <Button accessibilityLabel={`Back to ${title}, the whole effect`} onPress={() => setOpened(screens.slice(0, 1))} variant="outline">
              Whole effect
            </Button>
          ) : null}
        </View>
        <EditorContext.Provider value={{ root, draft, check, readOnly, edit: onEdit, open, answered }}>
          <Scroll
            key={keyOfScreen(screen)}
            onLeave={(y) => offsets.set(keyOfScreen(screen), y)}
            place={place === heading(screen) ? "" : place}
            start={offsets.get(keyOfScreen(screen)) ?? 0}
            title={heading(screen)}
          >
            {body}
          </Scroll>
        </EditorContext.Provider>
      </View>
    </Modal>
  );
}

/** Of a window's height, the room kept free under an Android form, so its last field can be scrolled above the keyboard. */
const KEYBOARD_ROOM = 0.5;

/**
 * One screen's scrolling body, its title first (a screen reader starts there). The field being typed in stays above the
 * keyboard: iOS insets the scroll view; Android tells an open Modal nothing dependable about its keyboard, so there the
 * focused field is scrolled to the top of the view instead, with room under the last one to do it.
 */
function Scroll({ title, place, start, onLeave, children }: { title: string; place: string; start: number; onLeave: (y: number) => void; children: ReactNode }) {
  const heading = useRef<HostInstance>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const content = useRef<HostInstance>(null);
  const [from] = useState(start);
  const { height } = useWindowDimensions();
  const android = Platform.OS === "android";

  useEffect(() => {
    if (heading.current !== null) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
  }, []);

  function reveal() {
    const input = TextInput.State.currentlyFocusedInput();
    if (!android || !input || content.current === null) return;
    input.measureLayout(content.current, (_x, y) => scroll.current?.scrollTo({ y: Math.max(0, y - hit.minHeight), animated: true }));
  }

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentOffset={{ x: 0, y: from }}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      onScroll={(event) => onLeave(event.nativeEvent.contentOffset.y)}
      ref={scroll}
      scrollEventThrottle={64}
    >
      <View collapsable={false} onFocus={reveal} ref={content} style={[fx.content, { paddingBottom: android ? height * KEYBOARD_ROOM : space[8] }]}>
        <View style={styles.field}>
          <Text accessibilityRole="header" ref={heading} style={styles.title}>
            {title}
          </Text>
          {place === "" ? null : <Text style={styles.muted}>{place}</Text>}
        </View>
        {children}
      </View>
    </ScrollView>
  );
}

/** Parts of the stored effect the vocabulary does not know: kept as they are, and named, until the GM removes them. */
function Unshown({ root, base, draft, readOnly, onRemove }: { root: DescriptorNode; base: Path; draft: Draft; readOnly: boolean; onRemove: (path: Path) => void }) {
  const gaps = useMemo(() => {
    const node = nodeAt(root, draft, base);
    return node === undefined ? [] : formGaps(node, getAt(draft, base), base);
  }, [root, draft, base]);
  if (gaps.length === 0) return null;
  return (
    <View style={styles.notice}>
      <Text style={styles.noticeText}>These parts can’t be shown here. They stay as they are, but the effect can’t be saved with them.</Text>
      {gaps.map((gap) => (
        <View key={gap.path} style={styles.field}>
          <Text style={styles.body}>{gap.path}</Text>
          {readOnly || gap.problem !== "unknown field" ? null : (
            <Button accessibilityLabel={`Remove ${gap.path}`} onPress={() => onRemove(parsePath(gap.path))} variant="danger">
              Remove
            </Button>
          )}
        </View>
      ))}
    </View>
  );
}
