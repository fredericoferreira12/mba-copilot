'use client';

import { Check, Download, MessageSquare, MessageSquarePlus, Pencil, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { isImeComposing } from '@/lib/keyboard';
import type { ConversationIndexEntry } from '../types';

interface ChatListProps {
  /** The saved chats, newest first. */
  entries: ConversationIndexEntry[];
  /** The chat on screen now, if it has been saved yet. */
  activeId: string | null;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onExport: (id: string) => void;
  onNewChat: () => void;
  onExportAll: () => void;
}

/** A saved chat's date, short enough for a narrow panel. */
function shortDate(isoTimestamp: string): string {
  const when = new Date(isoTimestamp);
  if (Number.isNaN(when.getTime())) return '';
  return when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * The list of past chats. Opening one brings back its questions, its answers and the
 * passages each answer used; nothing here deletes a chat without being asked to.
 */
export default function ChatList({
  entries,
  activeId,
  onOpen,
  onRename,
  onDelete,
  onExport,
  onNewChat,
  onExportAll,
}: ChatListProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const startRename = (entry: ConversationIndexEntry) => {
    setRenamingId(entry.id);
    setDraftTitle(entry.title);
  };

  const commitRename = () => {
    if (renamingId && draftTitle.trim()) onRename(renamingId, draftTitle.trim());
    setRenamingId(null);
  };

  const confirmDelete = (entry: ConversationIndexEntry) => {
    if (confirm(`Delete "${entry.title}"? This chat is only in this browser, so it can't be undone.`)) {
      onDelete(entry.id);
    }
  };

  return (
    <div className="flex flex-col min-h-0">
      <button
        onClick={onNewChat}
        className="w-full flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-columbia-700 bg-columbia-50 hover:bg-columbia-100 rounded-lg transition-colors"
      >
        <MessageSquarePlus className="w-4 h-4" />
        New chat
      </button>

      {entries.length === 0 ? (
        <p className="text-xs text-slate-400 mt-4 px-1">
          Your past chats will appear here, with the sources each answer used.
        </p>
      ) : (
        <>
          <ul className="mt-3 space-y-0.5">
            {entries.map((entry) => {
              const isActive = entry.id === activeId;
              if (renamingId === entry.id) {
                return (
                  <li key={entry.id} className="flex items-center gap-1 px-1 py-1">
                    <input
                      autoFocus
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (isImeComposing(e.nativeEvent)) return; // the key picks or drops an IME word
                        if (e.key === 'Enter') commitRename();
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      className="flex-1 min-w-0 px-2 py-1 text-sm border border-columbia-400 rounded focus:outline-none"
                    />
                    <button onClick={commitRename} title="Save name" className="p-1 hover:bg-slate-100 rounded">
                      <Check className="w-3.5 h-3.5 text-green-600" />
                    </button>
                    <button onClick={() => setRenamingId(null)} title="Cancel" className="p-1 hover:bg-slate-100 rounded">
                      <X className="w-3.5 h-3.5 text-slate-500" />
                    </button>
                  </li>
                );
              }
              return (
                <li key={entry.id} className="group flex items-center gap-1">
                  <button
                    onClick={() => onOpen(entry.id)}
                    className={`flex-1 min-w-0 flex items-center gap-2 px-2 py-2 text-left rounded-lg transition-colors ${
                      isActive ? 'bg-columbia-50 text-columbia-800' : 'hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <MessageSquare className="w-4 h-4 flex-shrink-0 text-slate-400" />
                    <span className="flex-1 min-w-0 truncate text-sm">{entry.title}</span>
                    <span className="flex-shrink-0 text-xs text-slate-400">{shortDate(entry.updatedAt)}</span>
                  </button>
                  <span className="flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <button onClick={() => startRename(entry)} title="Rename" className="p-1 hover:bg-slate-100 rounded">
                      <Pencil className="w-3.5 h-3.5 text-slate-500" />
                    </button>
                    <button onClick={() => onExport(entry.id)} title="Download as Markdown" className="p-1 hover:bg-slate-100 rounded">
                      <Download className="w-3.5 h-3.5 text-slate-500" />
                    </button>
                    <button onClick={() => confirmDelete(entry)} title="Delete" className="p-1 hover:bg-slate-100 rounded">
                      <Trash2 className="w-3.5 h-3.5 text-red-500" />
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
          <button
            onClick={onExportAll}
            className="mt-3 w-full flex items-center justify-center gap-2 px-3 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download all chats
          </button>
        </>
      )}
    </div>
  );
}
