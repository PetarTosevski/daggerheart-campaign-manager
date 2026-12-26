import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Keyboard, Platform, ScrollView, View, type HostInstance } from "react-native";

import { styles } from "./styles";

/**
 * How far the keyboard covers `ref` from below, in points: measured in the window, so tab bars, banners and a window
 * Android already resized are counted right. 0 while the keyboard is closed or `enabled` is false.
 */
export function useKeyboardOverlap(ref: RefObject<HostInstance | null>, enabled = true): number {
  const [overlap, setOverlap] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    const shown = Keyboard.addListener("keyboardDidShow", (event) => {
      const top = event.endCoordinates.screenY;
      ref.current?.measureInWindow((_x, y, _width, height) => setOverlap(Math.max(0, y + height - top)));
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => setOverlap(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [enabled, ref]);
  return overlap;
}

/**
 * A scrolling form that keeps the field being typed in above the keyboard: iOS insets the scroll view itself, Android
 * gets the covered part taken off the view (its scroll view then brings the focused field into sight).
 */
export function FormScroll({ children }: { children: ReactNode }) {
  const frame = useRef<HostInstance>(null);
  const covered = useKeyboardOverlap(frame, Platform.OS === "android");
  return (
    <View collapsable={false} ref={frame} style={[styles.fill, { paddingBottom: covered }]}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.stack}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </View>
  );
}
