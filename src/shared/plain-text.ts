import type { Nodes } from 'mdast';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { isPlainParagraph } from './plain-paragraph.ts';

const markdown = unified().use(remarkParse).use(remarkGfm);

const blocks = new Set(['paragraph', 'heading', 'listItem', 'tableCell', 'blockquote', 'break']);

export function plainText(source: string) {
  if (isPlainParagraph(source)) return source.replace(/ +/g, ' ').trimEnd();
  const parts: string[] = [];
  const collect = (node: Nodes) => {
    if (node.type === 'text' || node.type === 'inlineCode') parts.push(node.value);
    else if (node.type === 'code') parts.push(` ${node.value} `);
    else if (node.type === 'image' && node.alt) parts.push(node.alt);
    else if (blocks.has(node.type) || (node.type === 'html' && /^<br\s*\/?>$/i.test(node.value)))
      parts.push(' ');
    if ('children' in node) node.children.forEach(collect);
  };
  collect(markdown.parse(source));
  return parts.join('').replace(/\s+/g, ' ').trim();
}
