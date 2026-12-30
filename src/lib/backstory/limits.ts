/**
 * The backstory assistant's numbers (plan backstory-assistant, BS1), shared by the server, the website and the phone
 * app. Framework-free.
 */

/** Messages one person may send per UTC day, over all their campaigns, unless the app owner sets another number (BS2). */
export const DEFAULT_BACKSTORY_DAILY = 40;

export const BACKSTORY_LIMITS = {
  /** A player's message, in characters. */
  message: 1500,
  /** A stored reply, in characters (the stream is cut there; the prompt asks for far less). */
  answer: 4000,
  /** A conversation's title. */
  title: 80,
  /** Messages per conversation, replies included. */
  messagesPerConversation: 200,
  /** The text of a flag for the GM. */
  flag: 600,
} as const;

/** What the model reads of a conversation: the last messages, within a number of characters. */
export const HISTORY_LIMITS = { messages: 20, chars: 12_000 } as const;

/** The title of a conversation with no message from the player yet. */
export const NEW_CONVERSATION_TITLE = "New backstory";
