import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONVERSATION_SCHEMA_VERSION,
  INDEX_KEY,
  conversationKey,
  conversationTitle,
  parseConversation,
  parseIndex,
  restorableMessages,
} from './conversations.ts';
import type { ChatSettings, Conversation, Message } from '../app/types.ts';

const settings: ChatSettings = {
  chat_model: 'gpt-4o-mini',
  top_k: 8,
  min_score: 0.3,
  system_prompt: 'Answer from the documents.',
};

/** A valid stored conversation, with any field overridden for the test at hand. */
function stored(over: Record<string, unknown> = {}): string {
  const conversation = {
    id: 'c1',
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    title: 'Dell working capital',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:05:00.000Z',
    messages: [{ role: 'user', content: 'What drives it?' }],
    ...over,
  };
  return JSON.stringify(conversation);
}

// ---------------------------------------------------------------- titles

test('a title comes from the first question, with whitespace collapsed', () => {
  assert.equal(conversationTitle('What   drives\nDell?'), 'What drives Dell?');
});

test('a long title is shortened to 60 characters and ends with an ellipsis', () => {
  const title = conversationTitle('q'.repeat(200));
  assert.equal([...title].length, 61); // 60 characters plus the ellipsis
  assert.ok(title.endsWith('…'));
});

test('a title never splits a multi-byte character', () => {
  // 'a' then 70 emoji, so the cap bites: cutting at 60 UTF-16 units lands inside a pair.
  const title = conversationTitle(`a${'\u{1F3AF}'.repeat(70)}`);
  assert.ok([...title].length <= 61);
  // A lone surrogate turns into U+FFFD when encoded, so a UTF-8 round trip catches it.
  assert.equal(Buffer.from(title, 'utf8').toString('utf8'), title);
});

test('an empty or whitespace-only question titles the chat "New chat"', () => {
  assert.equal(conversationTitle(''), 'New chat');
  assert.equal(conversationTitle('   \n\t '), 'New chat');
});

test('a conversation is stored under its own key, apart from the index', () => {
  assert.notEqual(conversationKey('c1'), INDEX_KEY);
  assert.ok(conversationKey('c1').includes('c1'));
});

// ------------------------------------------------- parsing a conversation

test('malformed stored JSON parses to null rather than throwing', () => {
  assert.equal(parseConversation('{oops'), null);
});

test('a missing conversation parses to null', () => {
  assert.equal(parseConversation(null), null);
});

test('a conversation missing its id parses to null', () => {
  assert.equal(parseConversation(stored({ id: undefined })), null);
});

test('a conversation missing its messages parses to null', () => {
  assert.equal(parseConversation(stored({ messages: undefined })), null);
});

test('a conversation from a newer schema version parses to null', () => {
  assert.equal(parseConversation(stored({ schemaVersion: CONVERSATION_SCHEMA_VERSION + 1 })), null);
});

test('a stored message keeps its sources, weak-match flag and conditions', () => {
  const messages: Message[] = [
    { role: 'user', content: 'What drives it?' },
    {
      role: 'assistant',
      content: 'Negative working capital.',
      sources: [{ text: 'excerpt', score: 0.42, filename: 'dell.pdf', document_id: 'd1' }],
      weakMatches: true,
      conditions: { settings, documentIds: ['d1'] },
    },
  ];
  const parsed = parseConversation(stored({ messages }));
  assert.deepEqual(parsed?.messages, messages);
});

test('a recorded model the app no longer offers is preserved, not replaced', () => {
  const retired: ChatSettings = { ...settings, chat_model: 'gpt-3.5-turbo' };
  const messages: Message[] = [
    { role: 'assistant', content: 'An old answer.', conditions: { settings: retired, documentIds: undefined } },
  ];
  const parsed = parseConversation(stored({ messages }));
  assert.equal(parsed?.messages[0].conditions?.settings.chat_model, 'gpt-3.5-turbo');
});

test('an answer that searched every document keeps an undefined scope', () => {
  const messages: Message[] = [
    { role: 'assistant', content: 'All of them.', conditions: { settings, documentIds: undefined } },
  ];
  const parsed = parseConversation(stored({ messages }));
  assert.ok(parsed?.messages[0].conditions);
  assert.equal(parsed?.messages[0].conditions?.documentIds, undefined);
});

// -------------------------------------------------------- parsing the index

test('a missing index parses to an empty index at the current version', () => {
  const index = parseIndex(null);
  assert.deepEqual(index, {
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    activeId: null,
    entries: [],
  });
});

test('a malformed index parses to an empty index rather than throwing', () => {
  assert.deepEqual(parseIndex('{oops').entries, []);
});

test('index entries with the wrong shape are dropped, the rest kept', () => {
  const raw = JSON.stringify({
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    activeId: 'c1',
    entries: [
      { id: 'c1', title: 'Kept', updatedAt: '2026-12-01T10:00:00.000Z' },
      { id: 'c2', title: 42, updatedAt: '2026-12-02T10:00:00.000Z' },
      { title: 'No id', updatedAt: '2026-12-03T10:00:00.000Z' },
    ],
  });
  assert.deepEqual(parseIndex(raw).entries, [
    { id: 'c1', title: 'Kept', updatedAt: '2026-12-01T10:00:00.000Z' },
  ]);
});

test('the index lists the most recently updated conversation first', () => {
  const raw = JSON.stringify({
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
    activeId: null,
    entries: [
      { id: 'old', title: 'Old', updatedAt: '2026-11-01T10:00:00.000Z' },
      { id: 'new', title: 'New', updatedAt: '2026-12-01T10:00:00.000Z' },
    ],
  });
  assert.deepEqual(parseIndex(raw).entries.map((e) => e.id), ['new', 'old']);
});

// ------------------------------------------------------------- restoring

test('a trailing question with no answer is dropped on restore', () => {
  const messages: Message[] = [
    { role: 'user', content: 'First?' },
    { role: 'assistant', content: 'An answer.' },
    { role: 'user', content: 'Cut off before the answer arrived?' },
  ];
  assert.deepEqual(restorableMessages(messages), messages.slice(0, 2));
});

test('a trailing answer is kept on restore', () => {
  const messages: Message[] = [
    { role: 'user', content: 'First?' },
    { role: 'assistant', content: 'An answer.' },
  ];
  assert.deepEqual(restorableMessages(messages), messages);
});

test('an empty conversation restores to no messages', () => {
  assert.deepEqual(restorableMessages([]), []);
});

test('a conversation that is only an unanswered question restores to no messages', () => {
  assert.deepEqual(restorableMessages([{ role: 'user', content: 'Cut off?' }]), []);
});

// A Conversation is what parseConversation returns, so the type is exercised here too.
test('a valid conversation keeps its id, title and timestamps', () => {
  const parsed: Conversation | null = parseConversation(stored());
  assert.equal(parsed?.id, 'c1');
  assert.equal(parsed?.title, 'Dell working capital');
  assert.equal(parsed?.createdAt, '2026-12-01T10:00:00.000Z');
  assert.equal(parsed?.updatedAt, '2026-12-01T10:05:00.000Z');
});
