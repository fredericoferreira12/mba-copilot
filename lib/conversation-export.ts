/**
 * Saved chats as Markdown, so nothing a student wrote is trapped in one browser. Free of
 * React and Next.js imports so `node --test` runs it directly.
 *
 * Each answer carries the conditions it ran under, the system prompt included in full. That
 * is the point of the export as much as the text is: an answer you cannot trace back to the
 * settings and documents that produced it is not evidence of anything.
 */

import type { Conversation, Message, TurnConditions } from '../app/types.ts';

/** The date part of an ISO timestamp, for headings and filenames. */
function dateOf(isoTimestamp: string): string {
  return isoTimestamp.slice(0, 10);
}

/** A relevance score as the percentage shown under Sources Used. */
function relevance(score: number): string {
  return `${Math.round(score * 100)}%`;
}

/** The retrieved passages under one answer. */
function sourcesBlock(message: Message): string[] {
  if (!message.sources?.length) return [];
  const lines = ['**Sources used**', ''];
  for (const source of message.sources) {
    lines.push(`- \`${source.filename}\` — relevance ${relevance(source.score)}`);
    if (source.text) lines.push(`  > ${source.text.replace(/\n+/g, ' ').trim()}`);
  }
  lines.push('');
  return lines;
}

/** What produced one answer: the settings, and the documents that were searched. */
function conditionsBlock(conditions: TurnConditions): string[] {
  const { settings, documentIds } = conditions;
  const scope =
    documentIds === undefined
      ? 'every document'
      : documentIds.length === 0
        ? 'no documents'
        : documentIds.join(', ');
  return [
    '**Answered with**',
    '',
    `- Model: ${settings.chat_model}`,
    `- Passages retrieved: ${settings.top_k}`,
    `- Minimum relevance: ${settings.min_score}`,
    `- Documents searched: ${scope}`,
    '',
    '<details><summary>Instructions in force</summary>',
    '',
    '```text',
    settings.system_prompt,
    '```',
    '',
    '</details>',
    '',
  ];
}

/** One question or answer, with everything recorded about it. */
function messageBlock(message: Message): string[] {
  const heading = message.role === 'user' ? '### Question' : '### Answer';
  const lines = [heading, '', message.content, ''];
  if (message.weakMatches) {
    lines.push('> Weak matches: no passage reached the minimum relevance, so the passages', '');
    lines.push('> below are only the closest ones.', '');
  }
  lines.push(...sourcesBlock(message));
  if (message.conditions) lines.push(...conditionsBlock(message.conditions));
  return lines;
}

/** One saved chat as Markdown. */
export function conversationToMarkdown(conversation: Conversation): string {
  const title = conversation.title || 'Untitled chat';
  const lines = [
    `# ${title}`,
    '',
    `Started ${dateOf(conversation.createdAt)} · last updated ${dateOf(conversation.updatedAt)}`,
    '',
    'Exported from MBA Copilot.',
    '',
  ];
  for (const message of conversation.messages) lines.push(...messageBlock(message));
  return lines.join('\n');
}

/** Every saved chat in one file, newest first. */
export function allConversationsToMarkdown(conversations: Conversation[]): string {
  const newestFirst = [...conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const header = ['# MBA Copilot — all saved chats', '', `${newestFirst.length} chat(s).`, ''];
  if (newestFirst.length === 0) {
    return [...header, 'There are no saved chats in this browser.', ''].join('\n');
  }
  return [...header, newestFirst.map(conversationToMarkdown).join('\n\n---\n\n')].join('\n');
}

/**
 * A filename for one chat: its title reduced to plain ASCII words, plus the date. Accents are
 * decomposed and their marks dropped rather than replaced, so "Análise" reads as "analise"
 * instead of "an-lise".
 */
export function exportFilename(conversation: Conversation): string {
  const slug = (conversation.title || 'chat')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'chat'}-${dateOf(conversation.updatedAt)}.md`;
}
