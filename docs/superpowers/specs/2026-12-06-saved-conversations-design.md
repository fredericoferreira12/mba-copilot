# Saved conversations: a sidebar of past chats

Design doc · 2026-12-06 · status: awaiting approval (no open questions)

## Intent and why

Today a conversation lives only in React state (`app/page.tsx`, `const [messages, setMessages] =
useState<Message[]>([])`). Reloading the page, closing the tab, or clicking **New Chat** destroys
it: the button even warns "Current conversation will be cleared." Nothing is written anywhere.

For a study assistant this is the weakest link in the product. The value of the copilot is the
thinking a student accumulates against their own course material — working through a case,
pressure-testing a recommendation, collecting the passages that support an argument. All of it is
thrown away at the end of every session, including the **Sources Used** trail that makes an answer
checkable in the first place.

The feature: a sidebar listing past conversations, each one restoring its messages, its retrieved
sources, and the conditions it ran under.

## Goals

- A conversation survives a page reload and a closed tab.
- Past conversations are listed, openable, renameable and deletable.
- Restoring a conversation restores its **Sources Used** (scores and filenames included), not just
  the text.
- Each answer records the conditions that produced it — model, passage count, relevance threshold,
  system prompt, and which documents were in scope — so two answers can be compared knowing what
  actually differed.
- **New Chat** files the current conversation instead of destroying it.
- A conversation can be exported to Markdown, and all of them can be exported at once.

## Non-goals

- Cross-device sync. History stays in the browser it was made in (see Approaches). Note the
  asymmetry this creates, which is deliberate and was discussed: documents and folders live in
  Pinecone and follow the student everywhere; conversations will not.
- Per-student accounts or identity. The app has one shared password; that does not change here.
- Search across past conversations. Worth doing later; the title list is enough to start.
- Branching or rewriting a past conversation. Opening one and continuing it is in scope.
- Any change to ingestion, embedding, Pinecone, or the Python backend. This is frontend-only.

## Anti-goals

Things that would make this a failure even if it technically worked:

- **Silent data loss**, from any cause: a full store, or a second tab overwriting the first. A
  study tool that quietly forgets is worse than one that never remembered. Nothing is ever deleted
  without the student asking.
- **A dishonest record.** If the app says an answer ran under certain settings, that must be true
  for that answer. A snapshot that silently goes stale is worse than no snapshot.
- **Silently changing the student's current settings** when they open an old chat.
- **Leaking one student's chats to another.** The password is shared with classmates
  (see AGENTS.md, "Sharing their copilot").
- Slowing down or complicating the main chat flow, which works well today.

## Constraints

- **Shared password.** `auth.ts` authenticates one site-wide password; there is no per-person
  identity. Anything stored server-side is readable by every classmate who has the password.
  There is also no sign-out anywhere in the app today.
- **No database.** Dependencies are `@vercel/blob`, `js-tiktoken`, `lucide-react`, `next`,
  `next-auth`, `react`, `react-dom`, `react-dropzone`, `react-markdown`. No Postgres, no KV.
- **`localStorage` is ~5 MB per origin,** and retrieved passages are bulky: a conversation holds
  up to 10 passages of source text per assistant turn.
- **Vercel Hobby plan.** No long-running or scheduled work available.
- **Repo conventions** (AGENTS.md): pure helpers go in `lib/`, unit-tested with `node --test`;
  TypeScript linted by eslint, no prettier; `npm run lint`, `npm run build` and `npm run test:js`
  must pass before anything is pushed.
- **Students sync their fork.** Changes should stay contained, to limit merge conflicts.

## Approaches

### A. Browser storage (`localStorage`) — chosen

- **For:** no new infrastructure, no accounts, no keys, nothing to configure. Instant reads and
  writes, no network round trip, works offline. Immune to the shared-password leak, because the
  data never leaves the machine. Smallest change to a 1,000-line page component, and the smallest
  surface to conflict on a fork sync.
- **Against:** history does not follow the student to another device or browser. Clearing browser
  data erases it. The ~5 MB ceiling allows roughly 15–25 conversations before the student has to
  export and delete some by hand.

### B. Vercel Blob, one JSON file per conversation

The private Blob store is already connected and used for upload parts (`lib/blob.ts`).

- **For:** uses storage that already exists. History follows the student to any device.
- **Against:** fatal as things stand — with one shared password, every classmate reads every
  conversation, including notes on group work. Fixing that means per-person identity, which is a
  rewrite of sign-in and a far bigger project than a sidebar.

### C. A real database (Vercel Postgres or KV)

- **For:** proper indexed storage, scales past any quota, makes search easy later.
- **Against:** a new account and integration, against the grain of a course that promises setup
  with "no coding required." Inherits exactly the same shared-password exposure as B.

### Decision

**A.** This is a personal study tool on the student's own laptop. B becomes the right answer the
day sign-in is per-person; that is a separate project and should not block saving history now.

On the quota, honestly: **nothing automatic reclaims space.** The ceiling is managed by telling
the student when they reach it and giving them export and delete. That is weaker than an
auto-pruning design, and it is the deliberate price of the "no silent data loss" anti-goal. At
15–25 conversations the ceiling is far enough away to be a once-a-semester annoyance rather than a
recurring one.

## Decisions taken in the conversation

- **Tabs, not stacked lists.** The left panel gets **Chats** / **Docs** tabs. The panel is narrow
  and already holds a scrolling document tree; two scrolling lists would compete for height.
- **New Chat is no longer destructive.** It files the current conversation and starts a fresh one;
  the `confirm()` warning at `app/page.tsx:672` goes away.
- **Export to Markdown**, including sources and the conditions each answer ran under.

## The how, as decided

### Storage shape

- **One `localStorage` key per conversation, plus one index key** listing ids, titles and
  timestamps. Not a single blob holding everything. Two reasons: a second tab can save a
  conversation without overwriting what the first tab saved (only the small index is contended,
  and it is re-read and merged on every write), and a quota failure costs one conversation instead
  of all of them.
- Both the index and each conversation carry a **schema version**, so a later format change can
  migrate rather than discard.
- **Per conversation:** a stable id, a title, created and updated timestamps, and the full
  `Message[]` with `sources` and `weakMatches` intact.
- **Per assistant turn**, not per conversation: the `ChatSettings` that produced it *and* the
  retrieval scope (the document ids that were in play). This is the only honest option — a student
  who continues an old chat under new settings must not have the record rewritten underneath their
  earlier answers. It means `Message` gains optional fields; this is a small addition to
  `app/types.ts`, not a redesign, but it does contradict an earlier draft of this doc that said no
  type change was needed.
- The recorded settings include **`system_prompt`, stored verbatim** — not via the non-default-only
  convention `settingsToStore` uses. A record of what ran has to be what ran. It is the setting
  students are most encouraged to change (AGENTS.md points them at it as the no-code way to change
  how the copilot answers), so it is the most likely explanation of why two answers differ.
  Roughly 1.5 KB per conversation; negligible against 5 MB.

### Behaviour

- **Titles** are generated from the first user message, truncated, and renameable by hand.
- **On reload, the most recent conversation reopens.** Coming back to find your work already on
  screen is the point of the feature. A turn cut off mid-flight (user message sent, no answer) is
  restored without the dangling user message, so it does not look like a bug.
- **Opening an old conversation** restores its messages and sources, and displays the conditions
  each answer ran under. It does **not** overwrite the student's current Settings. Continuing the
  conversation runs the new turn under the student's *current* settings, which are then recorded
  on that new turn.
- **Quota handling:** writes are attempted and `QuotaExceededError` is caught. The student is told
  plainly that storage is full, which conversation could not be saved, and offered export-all and
  delete. Nothing is discarded automatically, ever. If the store is still full on the next turn,
  the warning repeats rather than escalating to deletion.
- **Export** works for one conversation and for all of them at once. Export-all is what the
  storage-full message points at, so the escape hatch is real rather than twenty separate clicks.

### Code shape

- **Pure logic in `lib/`** — serialising, parsing untrusted stored JSON, titling, merging the index
  on write — as testable functions with `node --test`, matching `lib/settings.ts` and
  `lib/selection.ts`. Stored data is validated on read the way `readStoredSettings` already
  validates settings: a corrupt or hand-edited entry must never crash the app.
- There is no pruning function. Earlier drafts of this doc implied one; that was a wording error,
  resolved in favour of the anti-goal.

## Shared machines: resolved

Stored conversations outlive the session cookie, and the app has no sign-out, so on a shared
laptop or lab machine someone could open the browser later and read the history without the site
password.

**The student confirmed this copilot is only used on machines they alone use.** So per-browser
storage already satisfies the leak anti-goal: nothing is gated on the session or cleared on
expiry, and no sign-out control is added.

Recorded because it is an assumption, not a property of the code. If the copilot is later used on
a shared machine, or the history becomes something worth protecting, this is the decision to
revisit.

## Left to the builder

- Exact component split for the sidebar, and whether the tab state is worth persisting.
- Markdown export layout, for single and bulk export.
- Precise truncation lengths for generated titles and stored source excerpts.
- Whether to debounce writes per message or per completed turn.
- How to display a multi-paragraph system prompt in the per-answer record without crowding the UI.
- Copy for the storage-full message, in the plain, non-technical register AGENTS.md requires.
