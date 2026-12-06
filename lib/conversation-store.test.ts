import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  type KeyValueStore,
  loadConversation,
  loadIndex,
  mergeIndexEntry,
  removeConversation,
  saveConversation,
  setActiveId,
} from './conversation-store.ts';
import { CONVERSATION_SCHEMA_VERSION, INDEX_KEY, conversationKey } from './conversations.ts';
import type { Conversation } from '../app/types.ts';

/** A stand-in for localStorage, so these run under `node --test` without a browser. */
function fakeStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

/** A store whose writes always fail, the way a full or blocked localStorage does. */
function failingStore(base: KeyValueStore, errorName: string): KeyValueStore {
  return {
    getItem: (key) => base.getItem(key),
    removeItem: (key) => base.removeItem(key),
    setItem: () => {
      const error = new Error('write refused');
      error.name = errorName;
      throw error;
    },
  };
}

function conversation(over: Partial<Conversation> = {}): Conversation {
  return {
    id: 'c1',
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    title: 'Dell working capital',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:05:00.000Z',
    messages: [
      { role: 'user', content: 'What drives it?' },
      {
        role: 'assistant',
        content: 'Negative working capital.',
        sources: [{ text: 'excerpt', score: 0.42, filename: 'dell.pdf', document_id: 'd1' }],
        weakMatches: false,
        conditions: {
          settings: { chat_model: 'gpt-4o', top_k: 5, min_score: 0.4, system_prompt: 'Be brief.' },
          documentIds: ['d1'],
        },
      },
    ],
    ...over,
  };
}

// ------------------------------------------------------------ round trip

test('a saved conversation can be loaded back whole', () => {
  const store = fakeStore();
  const original = conversation();
  assert.deepEqual(saveConversation(store, original), { ok: true });
  assert.deepEqual(loadConversation(store, 'c1'), original);
});

test('saving writes the conversation under its own key, not into the index', () => {
  const store = fakeStore();
  saveConversation(store, conversation());
  assert.ok(store.map.has(conversationKey('c1')));
  assert.ok(store.map.has(INDEX_KEY));
  assert.ok(!(store.map.get(INDEX_KEY) ?? '').includes('Negative working capital'));
});

test('saving adds an index entry with the title and updated time', () => {
  const store = fakeStore();
  saveConversation(store, conversation());
  assert.deepEqual(loadIndex(store).entries, [
    { id: 'c1', title: 'Dell working capital', updatedAt: '2026-12-01T10:05:00.000Z' },
  ]);
});

test('re-saving a conversation updates its entry in place, not twice', () => {
  const store = fakeStore();
  saveConversation(store, conversation());
  saveConversation(store, conversation({ title: 'Renamed', updatedAt: '2026-12-02T10:00:00.000Z' }));
  assert.deepEqual(loadIndex(store).entries, [
    { id: 'c1', title: 'Renamed', updatedAt: '2026-12-02T10:00:00.000Z' },
  ]);
});

test('the index lists the most recently updated conversation first', () => {
  const store = fakeStore();
  saveConversation(store, conversation({ id: 'older', updatedAt: '2026-11-01T10:00:00.000Z' }));
  saveConversation(store, conversation({ id: 'newer', updatedAt: '2026-12-01T10:00:00.000Z' }));
  assert.deepEqual(loadIndex(store).entries.map((e) => e.id), ['newer', 'older']);
});

// ------------------------------------------------------------- two tabs

test("a second tab's save keeps the first tab's index entry", () => {
  const store = fakeStore();
  saveConversation(store, conversation({ id: 'mine' }));
  // Another tab saves its own chat straight into the shared store, after this tab last read
  // the index. The next save here must merge against what is stored now, not what it saw.
  saveConversation(store, conversation({ id: 'other-tab', updatedAt: '2026-12-03T10:00:00.000Z' }));
  saveConversation(store, conversation({ id: 'mine', updatedAt: '2026-12-04T10:00:00.000Z' }));

  assert.deepEqual(loadIndex(store).entries.map((e) => e.id).sort(), ['mine', 'other-tab']);
});

test('merging an entry never drops the entries already listed', () => {
  const index = {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    activeId: null,
    entries: [{ id: 'kept', title: 'Kept', updatedAt: '2026-11-01T10:00:00.000Z' }],
  };
  const merged = mergeIndexEntry(
    index,
    { id: 'added', title: 'Added', updatedAt: '2026-12-01T10:00:00.000Z' },
    'added',
  );
  assert.deepEqual(merged.entries.map((e) => e.id), ['added', 'kept']);
  assert.equal(merged.activeId, 'added');
});

// --------------------------------------------------------- a full store

test('a full store reports ok:false reason "full" and leaves the index unchanged', () => {
  const store = fakeStore();
  saveConversation(store, conversation({ id: 'first' }));
  const before = store.map.get(INDEX_KEY);

  const result = saveConversation(failingStore(store, 'QuotaExceededError'), conversation({ id: 'second' }));

  assert.deepEqual(result, { ok: false, reason: 'full' });
  assert.equal(store.map.get(INDEX_KEY), before);
});

test('a store that throws for any other reason reports ok:false reason "unavailable"', () => {
  const store = fakeStore();
  const result = saveConversation(failingStore(store, 'SecurityError'), conversation());
  assert.deepEqual(result, { ok: false, reason: 'unavailable' });
});

test('a full store does not remove the conversation already stored', () => {
  const store = fakeStore();
  saveConversation(store, conversation({ title: 'Original' }));

  saveConversation(failingStore(store, 'QuotaExceededError'), conversation({ title: 'Longer version' }));

  assert.equal(loadConversation(store, 'c1')?.title, 'Original');
});

// ---------------------------------------------------------- remove, active

test('removing a conversation deletes its key and its index entry', () => {
  const store = fakeStore();
  saveConversation(store, conversation());
  removeConversation(store, 'c1');
  assert.equal(store.map.has(conversationKey('c1')), false);
  assert.deepEqual(loadIndex(store).entries, []);
});

test('removing the active conversation clears activeId', () => {
  const store = fakeStore();
  saveConversation(store, conversation());
  setActiveId(store, 'c1');
  removeConversation(store, 'c1');
  assert.equal(loadIndex(store).activeId, null);
});

test('removing one conversation leaves the others listed', () => {
  const store = fakeStore();
  saveConversation(store, conversation({ id: 'keep' }));
  saveConversation(store, conversation({ id: 'drop' }));
  removeConversation(store, 'drop');
  assert.deepEqual(loadIndex(store).entries.map((e) => e.id), ['keep']);
});

test('setActiveId records which conversation reopens', () => {
  const store = fakeStore();
  saveConversation(store, conversation());
  setActiveId(store, 'c1');
  assert.equal(loadIndex(store).activeId, 'c1');
  setActiveId(store, null);
  assert.equal(loadIndex(store).activeId, null);
});

// -------------------------------------------------------------- loading

test('loading a conversation the index does not know returns null', () => {
  const store = fakeStore();
  saveConversation(store, conversation());
  assert.equal(loadConversation(store, 'never-saved'), null);
});

test('loading when nothing is stored returns null rather than throwing', () => {
  assert.equal(loadConversation(fakeStore(), 'c1'), null);
});

test('an empty store reads as an empty index', () => {
  assert.deepEqual(loadIndex(fakeStore()), {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    activeId: null,
    entries: [],
  });
});
