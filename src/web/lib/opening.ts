import type { Editor } from '@tiptap/core';
import type { ComposerActions } from './composer-editor';

export interface OpeningChat {
  key: string;
  editor: Editor;
  actions: ComposerActions;
  queued: boolean;
  files: File[];
  close(): void;
}

let opening: OpeningChat | undefined;
export function showOpening(chat: OpeningChat) {
  opening = chat;
}

export function hideOpening() {
  const chat = opening;
  opening = undefined;
  if (chat) {
    chat.close();
    chat.editor.destroy();
  }
}
export function takeOpening(key: string | undefined) {
  const chat = opening;
  if (!chat) return;
  if (
    chat.key !== key ||
    window.location.pathname !== '/' ||
    window.location.hash ||
    window.location.search
  ) {
    hideOpening();
    return;
  }
  opening = undefined;
  const focus = chat.editor.isFocused;
  chat.close();
  return { ...chat, focus };
}
export function openingEditor(key: string | undefined) {
  return opening?.key === key ? opening?.editor : undefined;
}
