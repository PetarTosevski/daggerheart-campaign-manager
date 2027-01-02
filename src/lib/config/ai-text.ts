/** The words of a campaign's AI switch (plan ai-switch; the question is the user's, 2027-01-02), for the website and the phone. */
export const AI_TEXT = {
  title: "AI in your game",
  question: "We know not everyone is comfortable with AI in their games. Would you like it turned on or off?",
  label: "Use AI in this campaign",
  hint: "For everyone at the table.",
  /** What the switch turns off. */
  offTitle: "Turned off with it",
  off: ["The Lorekeeper", "The Weaver", "The Scribe", "The map generator and room furnishing"],
  /** User 2027-01-02: these two ignore the switch, so the GM is told. */
  stays: "Two things still use AI: importing a character from photos, when you choose to, and matching a new table ruling to your House rules.",
  kept: "Nothing is deleted. Conversations and session notes come back if you turn AI on again, including sessions the notetaker sends meanwhile.",
  offNotice: "AI is turned off in this campaign.",
  offNoticeGm: "You can turn it on in Campaign settings, under AI.",
  openSettings: "Open AI settings",
} as const;

/** The Weaver's section of Campaign settings (plan ai-switch). */
export const WEAVER_TEXT = {
  enabled: { label: "Use The Weaver in this campaign", hint: "It asks players questions that help them write their own backstory. Turned off, its conversations are kept." },
  secrets: {
    label: "Check ideas against my private notes",
    hint: "When a player's idea clashes with your private notes or the hidden parts of the frame, only you are told. Players are never shown that material.",
  },
  daily: "Messages per person per day",
  dailyHint: (app: number) => `From 1 to ${app}, the app's own limit for a person across all campaigns.`,
  dailyBad: (app: number) => `Give a whole number from 1 to ${app}.`,
  save: "Save",
  saved: "Saved.",
  useApp: "Use the app's limit",
  offNotice: "The Weaver is turned off in this campaign.",
  offNoticeGm: "You can turn it on in Campaign settings, under The Weaver.",
  openSettings: "Open The Weaver's settings",
} as const;
