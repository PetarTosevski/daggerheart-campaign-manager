/**
 * The Backstory page's words (plan backstory-assistant, BS3). The assistant is called the Weaver (user, 2027-01-01);
 * "backstory" is the thing the player writes, and the word code and routes use.
 */

export const BACKSTORY_NAME = "The Weaver";
export const BACKSTORY_HELP = "A guide that asks questions to help you build your character's backstory. It won't write it for you.";
export const BACKSTORY_LINK = "Need help planning a backstory?";

export const NEW_CONVERSATION = "New conversation";
export const MINE_TITLE = "Your conversations";
export const MINE_EMPTY = "No conversations yet.";
export const SHARED_TITLE = "Shared by players";
export const SHARED_EMPTY = "No player shares a conversation with you.";
export const INTRO = "Start a conversation and the Weaver asks its first questions.";
export const INTRO_DRAFT = "Start a conversation about the character you are creating. The Weaver reads what you have picked so far and asks its first questions.";
export const INTRO_SHEET = "Start a conversation about this character and the Weaver asks its first questions.";
export const ANSWER_LABEL = "The Weaver's reply";
export const THINKING = "Thinking…";
export const STOPPED = "Stopped.";
export const YOU = "You";

export const COMPOSER_GROUP = "Write to the Weaver";
export const COMPOSER_LABEL = "Your message";
export const COMPOSER_PLACEHOLDER = "Answer, or tell the Weaver an idea…";

export const SHARE_LABEL = "Share with the GM";
export const SHARE_OFF = "Only you can read this conversation unless you share it.";
export const SHARE_ON = "Your GM and co-GMs can read this conversation.";
/** For the campaign's creator, who has no GM to share with. */
export const ONLY_YOU = "Only you can read this conversation.";
export const READ_ONLY = "Shared with you. You can read it, not write in it.";

export const DISCLOSURE = "If an idea clashes with something only the GM knows, the GM is told about that one point.";

export const SAVE_SUMMARY = "Save summary";
/** A player's new journal page is read by the GM (`defaultVisibility`, src/lib/domain/notes/visibility.ts). */
export const SAVE_HINT = "Saves notes of your own ideas as a page in your journal. Your GM can read the page unless you change its visibility.";
/** The creator's own pages start private. */
export const SAVE_HINT_CREATOR = "Saves notes of your own ideas as a private page in your journal.";
export const SAVING = "Saving your summary…";
export const SAVED = "Saved to your journal";
export const OPEN_PAGE = "Open the page";
export const PAGE_GONE = "The page is no longer in your journal.";

export const FLAGS_TITLE = "Clashes with your notes";
export const FLAGS_HINT = "Only you and co-GMs see these. The player was not told what clashed.";
export const FLAGS_EMPTY = "No clashes to look at.";
export const FLAGS_OFF = "The check against your private notes is off. Turn it on in Campaign settings, Lorekeeper.";

export const FEATURE_OFF = "The Weaver is switched off.";
/** The Lorekeeper's message for the shared monthly budget speaks of the Lorekeeper; this page has its own. */
export const BUDGET_REACHED = "This month's budget for AI replies is used up. The Weaver is back next month.";
