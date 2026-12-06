# Saved Conversations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A sidebar of past chats in MBA Copilot, each restoring its messages, its Sources Used, and the conditions every answer ran under.

**Architecture:** Browser-only persistence. One `localStorage` entry per conversation plus one small index entry, so a second tab cannot clobber the first and a quota failure costs one conversation instead of all of them. All logic that can be pure lives in `lib/` behind an injected key-value store so `node --test` can exercise it without a DOM; `app/page.tsx` keeps only React wiring.

**Tech Stack:** Next.js 16 (App Router, React 19), TypeScript, Tailwind, `lucide-react` icons, `node --test` for unit tests. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-06-saved-conversations-design.md`

## Global Constraints

- **Nothing is ever deleted automatically.** No pruning function exists. A full store produces a warning plus export/delete offers.
- **Conditions are recorded per assistant turn**, never once per conversation.
- `system_prompt` is stored **verbatim** in each turn's record — not via the non-default-only convention in `lib/settings.ts`.
- Storage shape: **one key per conversation plus one index key.** Never a single blob holding all conversations.
- On reload the **most recent conversation reopens**; a turn cut off mid-flight is restored without its dangling user message.
- Opening an old conversation **never overwrites the student's current Settings**. New turns run under current settings and record those.
- Frontend only. No change to `serverless/`, Pinecone, or any API route.
- Pure helpers go in `lib/`, tested with `node --test` (`npm run test:js`). The repo has **no React component test harness** — UI tasks verify via `npm run lint`, `npm run build` and stated manual checks.
- Before any push: `npm run lint`, `npm run build`, `npm run test:js` must pass (AGENTS.md).
- Student-facing copy stays in the plain, non-technical register AGENTS.md requires.

## Review Focus

1. **Corrupt or hand-edited stored JSON** — a malformed conversation entry must be skipped, never crash the app or lose the other conversations. *(Task 1)*
2. **`localStorage` unavailable** (private mode, disabled storage) — the app must work exactly as it does today, silently without history. *(Task 2)*
3. **Quota exceeded mid-write** — the in-memory conversation must survive intact and the student must be told; nothing discarded. *(Task 2)*
4. **Two tabs open** — the second tab's index write must preserve the first tab's entry rather than overwrite the array. *(Task 2)*
5. **A recorded model no longer in `AVAILABLE_MODELS`, and non-ASCII titles** — a historical record must display what actually ran without coercion, and title truncation must not split a multi-byte character. *(Tasks 1 and 3)*

---

### Task 1: Conversation types and pure conversation logic

**Files:**
- Modify: `app/types.ts` (add types; extend `Message`)
- Create: `lib/conversations.ts`
- Test: `lib/conversations.test.ts`

**Interfaces:**
- Consumes: `ChatSettings`, `Message`, `Source` from `app/types.ts`.
- Produces:
  - `CONVERSATION_SCHEMA_VERSION: number` (value `1`)
  - `INDEX_KEY: string` (value `'mba-copilot:conversation-index'`)
  - `conversationKey(id: string): string`
  - `conversationTitle(firstUserMessage: string): string`
  - `parseConversation(raw: string | null): Conversation | null`
  - `parseIndex(raw: string | null): ConversationIndex`
  - `restorableMessages(messages: Message[]): Message[]`
  - Types `TurnConditions`, `Conversation`, `ConversationIndexEntry`, `ConversationIndex`

- [ ] **Step 1: Add types to `app/types.ts`**

```ts
export interface TurnConditions {
  settings: ChatSettings;          // verbatim, including system_prompt
  documentIds: string[] | undefined; // retrievalScope result; undefined = every document
}
```
Add `conditions?: TurnConditions` to `Message` (optional: messages saved before this feature, and user messages, have none).

```ts
export interface Conversation {
  id: string;
  schemaVersion: number;
  title: string;
  createdAt: string;  // ISO 8601
  updatedAt: string;  // ISO 8601
  messages: Message[];
}
export interface ConversationIndexEntry { id: string; title: string; updatedAt: string }
export interface ConversationIndex {
  schemaVersion: number;
  activeId: string | null;
  entries: ConversationIndexEntry[];  // newest updatedAt first
}
```

- [ ] **Step 2: Write the failing tests** in `lib/conversations.test.ts`

Follow the style of `lib/selection.test.ts` (`node:test` + `node:assert/strict`, one behaviour per test, plain-English test names).

```ts
test('a title comes from the first question, collapsed and shortened', …)
  // 'What   drives\nDell?' -> 'What drives Dell?'
  // a 200-character question -> 60 characters or fewer, ending '…'
test('a title never splits a multi-byte character', …)
  // a long question of 'é' repeated: [...title].length is within the cap and no U+FFFD appears
test('an empty or whitespace-only question titles the chat "New chat"', …)
test('malformed stored JSON parses to null rather than throwing', …)       // '{oops'
test('a conversation missing its id or messages parses to null', …)
test('a conversation from a newer schema version parses to null', …)       // forward-incompatible
test('a stored message keeps its sources, weak-match flag and conditions', …)
test('a recorded model the app no longer offers is preserved, not replaced', …)
  // conditions.settings.chat_model === 'gpt-3.5-turbo' survives a round trip
test('a missing index parses to an empty index at the current version', …) // parseIndex(null)
test('a malformed index parses to an empty index rather than throwing', …)
test('index entries with the wrong shape are dropped, the rest kept', …)
test('a trailing question with no answer is dropped on restore', …)
test('a trailing answer is kept on restore', …)
test('an empty conversation restores to no messages', …)
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npm run test:js`
Expected: FAIL — `lib/conversations.ts` cannot be resolved.

- [ ] **Step 4: Implement `lib/conversations.ts`**

File-level docstring in the house style: say it is free of React/Next imports so `node --test` runs it directly (see `lib/selection.ts`).

- `conversationTitle`: trim, collapse all whitespace runs to one space, cap at 60 **code points** (use `[...string]`, not `.slice`, which is what keeps Step 2's multi-byte test green), append `'…'` when truncated, fall back to `'New chat'`.
- `parseConversation` / `parseIndex`: validate every field by type the way `readStoredSettings` in `lib/settings.ts` does — unknown first, then narrow. Reject a `schemaVersion` greater than `CONVERSATION_SCHEMA_VERSION`. Drop malformed index entries individually; return entries sorted newest `updatedAt` first.
- `restorableMessages`: return the messages with a single trailing `role: 'user'` message removed.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm run test:js`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/types.ts lib/conversations.ts lib/conversations.test.ts
git commit -m "feat: conversation types and pure conversation logic"
```

---

### Task 2: Storage layer

**Files:**
- Create: `lib/conversation-store.ts`
- Test: `lib/conversation-store.test.ts`

**Interfaces:**
- Consumes: everything Task 1 produces.
- Produces:
  - `interface KeyValueStore { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }`
  - `browserStore(): KeyValueStore | null` — `null` when `localStorage` is unavailable
  - `loadIndex(store: KeyValueStore): ConversationIndex`
  - `loadConversation(store: KeyValueStore, id: string): Conversation | null`
  - `saveConversation(store: KeyValueStore, c: Conversation): SaveResult`
  - `type SaveResult = { ok: true } | { ok: false; reason: 'full' | 'unavailable' }`
  - `removeConversation(store: KeyValueStore, id: string): void`
  - `setActiveId(store: KeyValueStore, id: string | null): void`
  - `mergeIndexEntry(index: ConversationIndex, entry: ConversationIndexEntry, activeId: string | null): ConversationIndex`

- [ ] **Step 1: Write the failing tests** in `lib/conversation-store.test.ts`

Use a fake `KeyValueStore` backed by a `Map`, plus a variant whose `setItem` throws a `DOMException`-shaped error with `name: 'QuotaExceededError'`.

```ts
test('a saved conversation can be loaded back whole', …)              // sources + conditions intact
test('saving writes the conversation under its own key, not into the index', …)
  // store holds conversationKey(id) AND INDEX_KEY; index holds no messages
test('saving adds an index entry with the title and updated time', …)
test('a second tab\'s save keeps the first tab\'s index entry', …)
  // write A; snapshot index; write B from a store whose index still only knows A -> both present
test('re-saving a conversation updates its entry in place, not twice', …)
test('the index lists the most recently updated conversation first', …)
test('a full store reports ok:false reason "full" and leaves the index unchanged', …)
test('a store that throws for any other reason reports ok:false reason "unavailable"', …)
test('a full store does not remove the conversation already stored', …)
test('removing a conversation deletes its key and its index entry', …)
test('removing the active conversation clears activeId', …)
test('setActiveId records which conversation reopens', …)
test('loading a conversation the index does not know returns null', …)
test('loading when nothing is stored returns null rather than throwing', …)
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:js`
Expected: FAIL — `lib/conversation-store.ts` cannot be resolved.

- [ ] **Step 3: Implement `lib/conversation-store.ts`**

- `saveConversation`: write the conversation key **first**, then re-read the index with `loadIndex`, merge via `mergeIndexEntry`, write the index. Re-reading inside the call is what makes the two-tab test pass — never merge against an index captured earlier.
- Catch the `setItem` throw. Report `reason: 'full'` when the error's `name` is `'QuotaExceededError'` or `'NS_ERROR_DOM_QUOTA_REACHED'`, otherwise `'unavailable'`. Leave stored data as it is; discard nothing.
- `browserStore`: probe `localStorage` inside `try`/`catch` and return `null` on any throw, so private mode degrades to no history.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm run test:js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/conversation-store.ts lib/conversation-store.test.ts
git commit -m "feat: per-conversation localStorage layer with index merge"
```

---

### Task 3: Markdown export

**Files:**
- Create: `lib/conversation-export.ts`
- Test: `lib/conversation-export.test.ts`

**Interfaces:**
- Consumes: `Conversation`, `TurnConditions` from Task 1.
- Produces:
  - `conversationToMarkdown(c: Conversation): string`
  - `allConversationsToMarkdown(cs: Conversation[]): string`
  - `exportFilename(c: Conversation): string` — slug of the title plus the date, ending `.md`

- [ ] **Step 1: Write the failing tests** in `lib/conversation-export.test.ts`

```ts
test('the export leads with the title and the date', …)
test('questions and answers are labelled and in order', …)
test('every source is listed with its filename and relevance percentage', …)
  // score 0.4213 -> '42%'
test('an answer records the model, passages, relevance and documents in scope', …)
test('"every document" is named when the scope was undefined', …)
test('the system prompt is included verbatim', …)
test('a weak-match answer is marked as such', …)
test('export-all separates conversations and keeps newest first', …)
test('a filename is safe: no slashes, spaces or accents', …)   // 'Análise de Dell' -> 'analise-de-dell-...'
test('an untitled or empty conversation still exports a usable filename', …)
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:js`
Expected: FAIL — `lib/conversation-export.ts` cannot be resolved.

- [ ] **Step 3: Implement `lib/conversation-export.ts`**

Layout is the implementer's to choose within the assertions above. Put the per-answer conditions in a collapsed detail block or an indented block so a multi-paragraph system prompt does not swamp the transcript. `exportFilename`: normalize to NFD, strip combining marks, lowercase, non-alphanumerics to `-`, collapse repeats.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm run test:js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add lib/conversation-export.ts lib/conversation-export.test.ts
git commit -m "feat: Markdown export for one conversation and for all"
```

---

### Task 4: Chats sidebar and panel tabs

**Files:**
- Create: `app/components/ChatList.tsx`
- Modify: `app/page.tsx` (sidebar header at ~`748-770`: wrap the existing Documents content in a tab panel)

**Interfaces:**
- Consumes: `ConversationIndexEntry` (Task 1).
- Produces: default export
  `ChatList({ entries, activeId, onOpen, onRename, onDelete, onExport, onNewChat, onExportAll }: ChatListProps)`,
  with `onOpen(id: string)`, `onRename(id: string, title: string)`, `onDelete(id: string)`, `onExport(id: string)`, `onNewChat()`, `onExportAll()`.

No React test harness exists in this repo, so this task is verified by lint, build and the manual checks below.

- [ ] **Step 1: Implement `ChatList`**

A `+ New chat` button, then the entries newest first: title, relative or short date, and a per-row menu with **Rename**, **Export** and **Delete**. The active row is visually marked. Empty state: one plain line saying past chats will appear here. Match the existing Tailwind vocabulary in `app/page.tsx` (`columbia-*` accents, `slate-*` text, `rounded-lg`, `hover:bg-slate-100`). Deleting asks for confirmation naming the chat.

- [ ] **Step 2: Add the tabs to `app/page.tsx`**

Add `const [panelTab, setPanelTab] = useState<'chats' | 'docs'>('chats')`. Replace the `<h2>Documents</h2>` heading with two tab buttons, **Chats** and **Docs**, and render `ChatList` or the existing documents content accordingly. The existing document markup moves unchanged — do not restyle the tree, the dropzone or the Upload Folder button.

- [ ] **Step 3: Verify it builds and lints**

Run: `npm run lint && npm run build`
Expected: both pass, no new warnings.

- [ ] **Step 4: Manual check**

Run `npm run dev:all`, sign in, and confirm: both tabs switch, the documents tab behaves exactly as before, the chats tab shows its empty state, and the sidebar still collapses and resizes.

- [ ] **Step 5: Commit**

```bash
git add app/components/ChatList.tsx app/page.tsx
git commit -m "feat: Chats/Docs tabs and the past-chats list"
```

---

### Task 5: Wire persistence into the chat flow

**Files:**
- Modify: `app/page.tsx` — `handleSubmit` (~`252-305`), `handleNewChat` (~`671-680`), the mount effects (~`210-222`), the header (~`901-909`)

**Interfaces:**
- Consumes: everything Tasks 1–4 produce.
- Produces: no new exports.

- [ ] **Step 1: Record conditions on each answer**

In `handleSubmit`, attach `conditions: { settings, documentIds: scope }` to the assistant message pushed on success. `scope` is already computed at the top of the function; `settings` is current state. The error-path assistant message gets no conditions.

- [ ] **Step 2: Hold the active conversation and autosave**

Add state for the active conversation id, its `createdAt`, and the index entries. After a turn completes (success or error), build the `Conversation` and call `saveConversation`. Generate the id with `crypto.randomUUID()` on the first turn of a chat, and the title with `conversationTitle` from the first user message. Save once per completed turn, not per keystroke. Skip all of it when `browserStore()` returns `null`.

- [ ] **Step 3: Reopen the most recent conversation on mount**

Extend the existing settings-and-folders mount effect: read the index, set the entries, and if `activeId` names a loadable conversation, restore `restorableMessages(c.messages)` and its id and `createdAt`. Do **not** touch `settings` — the student's current Settings stand (Global Constraints). Keep the existing `eslint-disable-next-line react-hooks/set-state-in-effect` comment pattern already used there.

- [ ] **Step 4: Make New Chat non-destructive**

Rewrite `handleNewChat`: no `confirm()`. Save the current conversation if it has messages, then clear `messages`, `input`, `error` and `expandedSources`, and clear the active id so the next turn starts a new conversation. Delete the obsolete confirm string.

- [ ] **Step 5: Handle a full store**

When `saveConversation` returns `{ ok: false, reason: 'full' }`, show a dismissible banner in the style of the existing `uploadError` banner (it persists until dismissed rather than clearing after 5 seconds). Copy, plain register, naming the chat at risk and offering a way out — e.g. *"There's no room left to save \"<title>\". Download your chats, then delete the ones you don't need."* — with a button calling `onExportAll`. `reason: 'unavailable'` is silent: history simply does not work in that browser.

- [ ] **Step 6: Show each answer's conditions**

Under an answer's existing **Sources Used** disclosure, add a second collapsed disclosure showing that turn's model, passages, relevance threshold, documents in scope, and system prompt. Messages without `conditions` (older, or the error reply) show nothing.

- [ ] **Step 7: Wire the sidebar handlers**

Connect `ChatList`'s `onOpen` (save current, then load), `onRename` (update title, re-save, refresh entries), `onDelete` (`removeConversation`; if it was active, clear the chat), `onExport` (`conversationToMarkdown` named by `exportFilename`), `onNewChat` (`handleNewChat`) and `onExportAll` (`allConversationsToMarkdown` over every loadable conversation, downloaded as one file via a Blob URL). All downloads go through one shared Blob-URL helper.

- [ ] **Step 8: Verify**

Run: `npm run lint && npm run build && npm run test:js`
Expected: all pass.

- [ ] **Step 9: Manual check against the spec's goals**

With `npm run dev:all`: ask a question, reload — the conversation and its Sources Used come back. Click New Chat — the old chat appears in the list, nothing is lost and no confirm dialog appears. Open the old chat, change Settings, ask again — the new answer records the new settings while the earlier answers keep theirs. Rename and delete a chat. Export one and all. Open a second tab, save a chat in each, reload both — both chats are listed. Finally untick some documents, ask, and confirm the recorded scope matches.

- [ ] **Step 10: Commit**

```bash
git add app/page.tsx
git commit -m "feat: save, restore and export conversations"
```
