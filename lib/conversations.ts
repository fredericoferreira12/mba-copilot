/**
 * Saved chats: the shape they are stored in, and the pure logic for titling, reading and
 * restoring them. Free of React and Next.js imports so `node --test` runs it directly.
 *
 * Stored data is never trusted: a student can edit localStorage by hand, an older version of
 * the app may have written it, and a newer one may have written a shape this code cannot
 * read. Everything here validates field by field and gives up on one entry rather than
 * throwing, so a single bad conversation can never take the app or the other chats down.
 */

import type {
  ChatSettings,
  Conversation,
  ConversationIndex,
  ConversationIndexEntry,
  Message,
  Source,
  TurnConditions,
} from '../app/types.ts';

/** The version this code writes. A conversation stored by a newer version is not read. */
export const CONVERSATION_SCHEMA_VERSION = 1;

/** localStorage key of the one small entry listing every saved chat. */
export const INDEX_KEY = 'mba-copilot:conversation-index';

/** The longest a generated title may be, in characters the student would count. */
const TITLE_LIMIT = 60;

/** localStorage key holding one conversation. One key each, so two tabs don't collide. */
export function conversationKey(id: string): string {
  return `mba-copilot:conversation:${id}`;
}

/**
 * A chat's title, from the question that started it: whitespace collapsed and long questions
 * cut at `TITLE_LIMIT` *characters*. The cut counts code points, not UTF-16 units, so it
 * can never land inside an emoji or an accented letter and leave half of one behind.
 */
export function conversationTitle(firstUserMessage: string): string {
  const collapsed = firstUserMessage.replace(/\s+/g, ' ').trim();
  if (!collapsed) return 'New chat';
  const characters = [...collapsed];
  if (characters.length <= TITLE_LIMIT) return collapsed;
  return `${characters.slice(0, TITLE_LIMIT).join('')}\u2026`;
}

/** Parse JSON, or `undefined` when it is missing or not JSON at all. */
function parseJson(raw: string | null): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** A plain object, for narrowing stored values before reading their fields. */
function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/** One retrieved passage, or `null` when any field is missing or the wrong type. */
function readSource(value: unknown): Source | null {
  const source = asRecord(value);
  if (!source) return null;
  const { text, score, filename, document_id: documentId } = source;
  if (typeof text !== 'string' || typeof score !== 'number') return null;
  if (typeof filename !== 'string' || typeof documentId !== 'string') return null;
  return { text, score, filename, document_id: documentId };
}

/**
 * The settings an answer ran under. Kept exactly as stored: a model this version of the app
 * no longer offers is still what produced that answer, so it is never swapped for a current
 * one (unlike `readStoredSettings`, which is choosing settings to *use*).
 */
function readSettings(value: unknown): ChatSettings | null {
  const settings = asRecord(value);
  if (!settings) return null;
  const { chat_model: model, top_k: topK, min_score: minScore, system_prompt: prompt } = settings;
  if (typeof model !== 'string' || typeof topK !== 'number') return null;
  if (typeof minScore !== 'number' || typeof prompt !== 'string') return null;
  return { chat_model: model, top_k: topK, min_score: minScore, system_prompt: prompt };
}

/** What produced one answer, or `null` when the record is unreadable. */
function readConditions(value: unknown): TurnConditions | null {
  const conditions = asRecord(value);
  if (!conditions) return null;
  const settings = readSettings(conditions.settings);
  if (!settings) return null;
  const { documentIds } = conditions;
  // `undefined` is meaningful: that answer searched every document.
  if (documentIds === undefined || documentIds === null) return { settings, documentIds: undefined };
  if (!Array.isArray(documentIds) || !documentIds.every((id) => typeof id === 'string')) {
    return null;
  }
  return { settings, documentIds: documentIds as string[] };
}

/** One message, or `null` when it has no usable role and content. */
function readMessage(value: unknown): Message | null {
  const stored = asRecord(value);
  if (!stored) return null;
  const { role, content, sources, weakMatches, conditions } = stored;
  if (role !== 'user' && role !== 'assistant') return null;
  if (typeof content !== 'string') return null;

  const message: Message = { role, content };
  if (Array.isArray(sources)) {
    const read = sources.map(readSource).filter((source): source is Source => source !== null);
    if (read.length > 0) message.sources = read;
  }
  if (typeof weakMatches === 'boolean') message.weakMatches = weakMatches;
  const read = readConditions(conditions);
  if (read) message.conditions = read;
  return message;
}

/**
 * One saved chat, or `null` when it cannot be read: not JSON, missing its id, title,
 * timestamps or messages, or written by a newer version of the app whose shape is unknown.
 * Individual messages that cannot be read are dropped; the rest of the chat survives.
 */
export function parseConversation(raw: string | null): Conversation | null {
  const stored = asRecord(parseJson(raw));
  if (!stored) return null;

  const { id, schemaVersion, title, createdAt, updatedAt, messages } = stored;
  if (!isNonEmptyString(id) || !isNonEmptyString(title)) return null;
  if (!isNonEmptyString(createdAt) || !isNonEmptyString(updatedAt)) return null;
  if (typeof schemaVersion !== 'number' || schemaVersion > CONVERSATION_SCHEMA_VERSION) return null;
  if (!Array.isArray(messages)) return null;

  return {
    id,
    schemaVersion,
    title,
    createdAt,
    updatedAt,
    messages: messages
      .map(readMessage)
      .filter((message): message is Message => message !== null),
  };
}

/** An empty index at the version this code writes. */
function emptyIndex(): ConversationIndex {
  return { schemaVersion: CONVERSATION_SCHEMA_VERSION, activeId: null, entries: [] };
}

/** One index entry, or `null` when a field is missing or the wrong type. */
function readEntry(value: unknown): ConversationIndexEntry | null {
  const entry = asRecord(value);
  if (!entry) return null;
  const { id, title, updatedAt } = entry;
  if (!isNonEmptyString(id) || typeof title !== 'string' || !isNonEmptyString(updatedAt)) {
    return null;
  }
  return { id, title, updatedAt };
}

/**
 * The list of saved chats, newest first. Anything unreadable yields an empty index rather
 * than an error, and a single malformed entry is dropped while the rest are kept: a student
 * who loses one chat's listing should not lose the others.
 */
export function parseIndex(raw: string | null): ConversationIndex {
  const stored = asRecord(parseJson(raw));
  if (!stored) return emptyIndex();

  const { activeId, entries } = stored;
  const read = Array.isArray(entries)
    ? entries.map(readEntry).filter((entry): entry is ConversationIndexEntry => entry !== null)
    : [];
  read.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    activeId: isNonEmptyString(activeId) ? activeId : null,
    entries: read,
  };
}

/**
 * The messages to put back on screen. A question whose answer never arrived (the tab was
 * closed mid-turn) is left off, so a restored chat doesn't open on a question that looks
 * like it was ignored.
 */
export function restorableMessages(messages: Message[]): Message[] {
  const last = messages[messages.length - 1];
  return last?.role === 'user' ? messages.slice(0, -1) : messages;
}
