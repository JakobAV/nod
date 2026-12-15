import type { JSONContent } from '@tiptap/core';
import { isPlainParagraph } from '../../shared/plain-paragraph';

export function plainDraft(value: string) {
  return !value.endsWith(' ') && !/[.:]/.test(value) && isPlainParagraph(value);
}

export function plainContent(value: string): JSONContent | undefined {
  if (!value) return { type: 'doc', content: [] };
  if (plainDraft(value))
    return {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
    };
}
