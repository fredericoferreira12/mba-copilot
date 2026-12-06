/**
 * Where saved chats live: this browser's localStorage, one key per conversation plus one
 * small index key. Free of React and Next.js imports, and it never touches `localStorage`
 * directly — the store is passed in — so `node --test` runs it against a fake.
 *
 * One key each, rather than a single entry holding every chat, buys two things. A second tab
 * can save its own chat without overwriting what this tab saved, because every save re-reads
 * the index from the store and merges into what it finds there. And when the store is full,
 * only the conversation being written is lost, instead of all of them.
 */

import type { Conversation, ConversationIndex, ConversationIndexEntry } from '../app/types.ts';
import {
  CONVERSATION_SCHEMA_VERSION,
  INDEX_KEY,
  conversationKey,
  parseConversation,
  parseIndex,
} from './conversations.ts';

/** The slice of `localStorage` this module needs, so tests can supply their own. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * What a save did. `full` means this browser has no room left; `unavailable` means storage
 * cannot be written at all (private browsing, storage switched off), and history simply
 * doesn't work here. Neither ever discards a conversation already stored.
 */
export type SaveResult = { ok: true } | { ok: false; reason: 'full' | 'unavailable' };

/** The error names browsers use when storage is full. */
const QUOTA_ERRORS = new Set(['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED']);

/**
 * This browser's localStorage, or `null` when it cannot be used. Reading `localStorage` can
 * itself throw (storage disabled by policy), so the probe is inside the try.
 */
export function browserStore(): KeyValueStore | null {
  try {
    const probe = '__mba_copilot_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The list of saved chats as stored now. Never throws. */
export function loadIndex(store: KeyValueStore): ConversationIndex {
  try {
    return parseIndex(store.getItem(INDEX_KEY));
  } catch {
    return { schemaVersion: CONVERSATION_SCHEMA_VERSION, activeId: null, entries: [] };
  }
}

/** One saved chat, or `null` when it isn't stored or can't be read. */
export function loadConversation(store: KeyValueStore, id: string): Conversation | null {
  try {
    return parseConversation(store.getItem(conversationKey(id)));
  } catch {
    return null;
  }
}

/**
 * `index` with `entry` put in: replacing that conversation's entry if it already has one,
 * and keeping every other entry. Newest `updatedAt` first.
 */
export function mergeIndexEntry(
  index: ConversationIndex,
  entry: ConversationIndexEntry,
  activeId: string | null,
): ConversationIndex {
  const entries = [...index.entries.filter((existing) => existing.id !== entry.id), entry];
  entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { schemaVersion: CONVERSATION_SCHEMA_VERSION, activeId, entries };
}

/** Write the index, letting a storage failure reach the caller. */
function writeIndex(store: KeyValueStore, index: ConversationIndex): void {
  store.setItem(INDEX_KEY, JSON.stringify(index));
}

/** Which failure a thrown storage error is. */
function failureOf(error: unknown): SaveResult {
  const name = error instanceof Error ? error.name : '';
  return { ok: false, reason: QUOTA_ERRORS.has(name) ? 'full' : 'unavailable' };
}

/**
 * Save one conversation and list it.
 *
 * The conversation is written before the index on purpose: if the second write fails, the
 * chat is stored but unlisted, which is recoverable and invisible. The other order would
 * list a chat that cannot be opened. The index is re-read here, never passed in, so a save
 * from another tab in the meantime is merged rather than overwritten.
 */
export function saveConversation(store: KeyValueStore, conversation: Conversation): SaveResult {
  const entry: ConversationIndexEntry = {
    id: conversation.id,
    title: conversation.title,
    updatedAt: conversation.updatedAt,
  };
  try {
    store.setItem(conversationKey(conversation.id), JSON.stringify(conversation));
    const index = loadIndex(store);
    writeIndex(store, mergeIndexEntry(index, entry, index.activeId));
    return { ok: true };
  } catch (error) {
    return failureOf(error);
  }
}

/** Forget one conversation: its own entry and its place in the list. */
export function removeConversation(store: KeyValueStore, id: string): void {
  try {
    store.removeItem(conversationKey(id));
    const index = loadIndex(store);
    writeIndex(store, {
      schemaVersion: CONVERSATION_SCHEMA_VERSION,
      activeId: index.activeId === id ? null : index.activeId,
      entries: index.entries.filter((entry) => entry.id !== id),
    });
  } catch {
    // Nothing to undo: the list still reads, and the next save rewrites it.
  }
}

/** Record which conversation reopens on the next visit; `null` for a fresh chat. */
export function setActiveId(store: KeyValueStore, id: string | null): void {
  try {
    const index = loadIndex(store);
    writeIndex(store, { ...index, activeId: id });
  } catch {
    // The chat still works for this visit; only which one reopens is lost.
  }
}
