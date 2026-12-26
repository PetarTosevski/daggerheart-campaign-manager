import { StyleSheet } from "react-native";

import { colors } from "../../theme/colors";
import { type } from "../../theme/fonts";
import { hit, radius, space } from "../../theme/spacing";

/** The Homebrew screens. No fixed heights on text: rows and chips grow and wrap at large text sizes. */
export const styles = StyleSheet.create({
  fill: { flex: 1 },
  stack: { gap: space[4], paddingBottom: space[8] },
  section: { gap: space[3] },
  card: {
    backgroundColor: colors.panel,
    borderColor: colors.line,
    borderRadius: radius.lg,
    borderWidth: 1,
    gap: space[3],
    padding: space[4],
  },
  title: {
    color: colors.parchment,
    fontFamily: type.displayBold.fontFamily,
    fontSize: 28,
    fontWeight: type.displayBold.fontWeight,
  },
  h2: {
    color: colors.parchment,
    fontFamily: type.displayBold.fontFamily,
    fontSize: 20,
    fontWeight: type.displayBold.fontWeight,
  },
  body: { color: colors.body, fontFamily: type.sans.fontFamily, fontSize: 15 },
  muted: { color: colors.mutedText, fontFamily: type.sans.fontFamily, fontSize: 14 },
  label: { color: colors.parchment, fontFamily: type.sans.fontFamily, fontSize: 14 },
  error: { color: colors.danger, fontFamily: type.sans.fontFamily, fontSize: 15 },
  status: { color: colors.ok, fontFamily: type.sans.fontFamily, fontSize: 15 },
  field: { gap: space[1] },
  input: {
    backgroundColor: colors.raised,
    borderColor: colors.line2,
    borderRadius: radius.md,
    borderWidth: 1,
    color: colors.parchment,
    fontFamily: type.sans.fontFamily,
    fontSize: 16,
    minHeight: hit.minHeight,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  inputWrong: { borderColor: colors.danger },
  multiline: { minHeight: 120, paddingTop: space[3], textAlignVertical: "top" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space[2] },
  row: {
    borderColor: colors.line,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: space[1],
    justifyContent: "center",
    minHeight: hit.minHeight,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  rowName: {
    color: colors.parchment,
    fontFamily: type.sansMedium.fontFamily,
    fontSize: 16,
    fontWeight: type.sansMedium.fontWeight,
  },
  notice: {
    backgroundColor: colors.hopeBg,
    borderColor: colors.brand,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: space[2],
    padding: space[3],
  },
  noticeText: { color: colors.hope, fontFamily: type.sans.fontFamily, fontSize: 15 },
});
