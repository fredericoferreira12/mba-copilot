import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allConversationsToMarkdown,
  conversationToMarkdown,
  exportFilename,
} from './conversation-export.ts';
import { CONVERSATION_SCHEMA_VERSION } from './conversations.ts';
import type { ChatSettings, Conversation, Message } from '../app/types.ts';

const settings: ChatSettings = {
  chat_model: 'gpt-4o',
  top_k: 5,
  min_score: 0.4,
  system_prompt: 'Answer from the documents.\nNever invent numbers.',
};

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
        sources: [{ text: 'excerpt', score: 0.4213, filename: 'dell.pdf', document_id: 'd1' }],
        conditions: { settings, documentIds: ['d1'] },
      },
    ],
    ...over,
  };
}

test('the export leads with the title and the date', () => {
  const markdown = conversationToMarkdown(conversation());
  assert.ok(markdown.startsWith('# Dell working capital'));
  assert.ok(markdown.includes('2026-12-01'));
});

test('questions and answers are labelled and in order', () => {
  const markdown = conversationToMarkdown(conversation());
  const question = markdown.indexOf('What drives it?');
  const answer = markdown.indexOf('Negative working capital.');
  assert.ok(question > 0 && answer > question);
  assert.match(markdown, /question/i);
  assert.match(markdown, /answer/i);
});

test('every source is listed with its filename and relevance percentage', () => {
  const markdown = conversationToMarkdown(conversation());
  assert.ok(markdown.includes('dell.pdf'));
  assert.ok(markdown.includes('42%'));
});

test('an answer records the model, passages and relevance it ran with', () => {
  const markdown = conversationToMarkdown(conversation());
  assert.ok(markdown.includes('gpt-4o'));
  assert.ok(markdown.includes('5'));
  assert.ok(markdown.includes('0.4'));
});

test('the documents in scope are named', () => {
  const markdown = conversationToMarkdown(conversation());
  assert.ok(markdown.includes('d1'));
});

test('"every document" is named when the scope was undefined', () => {
  const messages: Message[] = [
    { role: 'assistant', content: 'All of them.', conditions: { settings, documentIds: undefined } },
  ];
  assert.match(conversationToMarkdown(conversation({ messages })), /every document/i);
});

test('the system prompt is included verbatim', () => {
  const markdown = conversationToMarkdown(conversation());
  assert.ok(markdown.includes('Answer from the documents.'));
  assert.ok(markdown.includes('Never invent numbers.'));
});

test('a weak-match answer is marked as such', () => {
  const messages: Message[] = [
    { role: 'user', content: 'Something unrelated?' },
    { role: 'assistant', content: "Your documents don't cover this.", weakMatches: true },
  ];
  assert.match(conversationToMarkdown(conversation({ messages })), /weak/i);
});

test('an answer with no recorded conditions still exports its text', () => {
  const messages: Message[] = [{ role: 'assistant', content: 'An older answer.' }];
  assert.ok(conversationToMarkdown(conversation({ messages })).includes('An older answer.'));
});

test('export-all separates conversations and keeps newest first', () => {
  const markdown = allConversationsToMarkdown([
    conversation({ id: 'older', title: 'Older chat', updatedAt: '2026-11-01T10:00:00.000Z' }),
    conversation({ id: 'newer', title: 'Newer chat', updatedAt: '2026-12-01T10:00:00.000Z' }),
  ]);
  assert.ok(markdown.indexOf('Newer chat') < markdown.indexOf('Older chat'));
  assert.ok(markdown.includes('---'));
});

test('export-all of nothing still produces a readable file', () => {
  assert.ok(allConversationsToMarkdown([]).length > 0);
});

test('a filename is safe: no slashes, spaces or accents', () => {
  const name = exportFilename(conversation({ title: 'Análise de Dell/Q3' }));
  assert.ok(name.startsWith('analise-de-dell-q3'));
  assert.ok(name.endsWith('.md'));
  assert.match(name, /^[a-z0-9.-]+$/);
});

test('an untitled conversation still exports a usable filename', () => {
  const name = exportFilename(conversation({ title: '' }));
  assert.match(name, /^[a-z0-9.-]+$/);
  assert.ok(name.endsWith('.md'));
  assert.ok(name.length > 3);
});

test('a filename carries the date so two exports do not collide by name', () => {
  assert.ok(exportFilename(conversation()).includes('2026-12-01'));
});
