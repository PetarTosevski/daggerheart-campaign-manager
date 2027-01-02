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
