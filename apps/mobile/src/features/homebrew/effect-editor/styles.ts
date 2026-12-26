import { StyleSheet } from "react-native";

import { colors } from "../../../theme/colors";
import { type } from "../../../theme/fonts";
import { hit, radius, space } from "../../../theme/spacing";

/** The effect editor's own pieces; the rest is the Homebrew screens' (../styles). Nothing has a fixed height. */
export const fx = StyleSheet.create({
  screen: { backgroundColor: colors.ink, flex: 1 },
  header: {
    borderBottomColor: colors.line,
    borderBottomWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space[2],
    justifyContent: "space-between",
    paddingHorizontal: space[4],
    paddingVertical: space[2],
  },
  content: { gap: space[4], padding: space[4] },
  group: { borderTopColor: colors.line, borderTopWidth: 1, gap: space[3], paddingTop: space[3] },
  groupTitle: {
    color: colors.mutedText,
    fontFamily: type.sansMedium.fontFamily,
    fontSize: 14,
    fontWeight: type.sansMedium.fontWeight,
  },
  box: { borderColor: colors.line, borderRadius: radius.md, borderWidth: 1, gap: space[3], padding: space[3] },
  boxTitle: {
    color: colors.parchment,
    fontFamily: type.sansMedium.fontFamily,
    fontSize: 15,
    fontWeight: type.sansMedium.fontWeight,
  },
  link: {
    alignItems: "center",
    backgroundColor: colors.raised,
    borderColor: colors.line2,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: "row",
    gap: space[3],
    minHeight: hit.minHeight,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  linkText: { flex: 1, gap: space[1] },
  arrow: { color: colors.mutedText, fontFamily: type.sans.fontFamily, fontSize: 20 },
  option: {
    borderColor: colors.line,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: space[1],
    justifyContent: "center",
    minHeight: hit.minHeight,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  optionOn: { backgroundColor: colors.hopeBg, borderColor: colors.brand },
});
