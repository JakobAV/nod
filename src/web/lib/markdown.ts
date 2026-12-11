import type { Root, Text, Element } from 'hast';
import type { Root as MarkdownRoot } from 'mdast';
import remarkInlineLinks from 'remark-inline-links';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { SKIP, visit } from 'unist-util-visit';

const markdown = unified().use(remarkParse).use(remarkGfm);

const blocks = new Set(['paragraph', 'heading', 'listItem', 'tableCell', 'blockquote', 'break']);

export function plainText(source: string) {
  const parts: string[] = [];
  visit(markdown.parse(source), (node) => {
    if (node.type === 'text' || node.type === 'inlineCode') parts.push(node.value);
    else if (node.type === 'code') parts.push(` ${node.value} `);
    else if (node.type === 'image' && node.alt) parts.push(node.alt);
    else if (blocks.has(node.type) || (node.type === 'html' && /^<br\s*\/?>$/i.test(node.value)))
      parts.push(' ');
  });
  return parts.join('').replace(/\s+/g, ' ').trim();
}

export function remarkLinkDestinations() {
  return (tree: MarkdownRoot) => {
    remarkInlineLinks()(tree);
    visit(tree, 'link', (node) => {
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, href: node.url } };
    });
  };
}

export function rehypeMessageBreaks() {
  return (tree: Root) => {
    visit(tree, 'element', (paragraph) => {
      if (['pre', 'code', 'table'].includes(paragraph.tagName)) return SKIP;
      if (paragraph.tagName !== 'p') return;
      visit(paragraph, (node, index, parent) => {
        if (node.type !== 'element') return;
        if (node.tagName === 'pre' || node.tagName === 'code') return SKIP;
        if (node.tagName !== 'br' || index === undefined) return;
        const next = parent?.children[index + 1];
        if (next?.type === 'text' && next.value.startsWith('\n')) next.value = next.value.slice(1);
      });
      return SKIP;
    });
  };
}

const directed = new Set([
  'p',
  'li',
  'ul',
  'ol',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'table',
  'td',
  'th',
]);

function letters(node: Root | Element, count = { rtl: 0, ltr: 0 }) {
  for (const child of node.children) {
    if (child.type === 'text') {
      for (const letter of child.value.match(/\p{L}/gu) ?? [])
        if (
          /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(
            letter,
          )
        )
          count.rtl++;
        else count.ltr++;
    } else if (child.type === 'element' && child.tagName !== 'code' && child.tagName !== 'pre')
      letters(child, count);
  }
  return count;
}

export function rehypeTextDirection() {
  return (tree: Root) => {
    visit(tree, 'element', (node) => {
      if (node.tagName === 'pre' || node.tagName === 'code') return SKIP;
      if (!directed.has(node.tagName)) return;
      const { rtl, ltr } = letters(node);
      if (rtl > ltr) node.properties = { ...node.properties, dir: 'rtl' };
    });
  };
}

export function rehypeDropBlankMessage() {
  return (tree: Root) => {
    if (tree.children.every((child) => child.type === 'text' && /^[\t\n\f\r ]*$/.test(child.value)))
      tree.children = [];
  };
}

function unlinkCode(node: Element) {
  node.children = node.children.flatMap((child) => {
    if (child.type !== 'element') return [child];
    unlinkCode(child);
    return child.tagName === 'a' ? child.children : [child];
  });
}

export function rehypeLocalLinks() {
  return (tree: Root) => {
    visit(tree, (node, index, parent) => {
      if (node.type === 'element') {
        if (node.tagName === 'code' || node.tagName === 'pre') {
          unlinkCode(node);
          return SKIP;
        }
        if (['a', 'script', 'style', 'textarea', 'title'].includes(node.tagName)) return SKIP;
      }
      if (node.type !== 'text' || index === undefined || !parent) return;
      const parts: (Text | Element)[] = [];
      const pattern = /(?<![\w/:])\/api\/artifacts\/[A-Za-z0-9_-]+(?:[?#][^\s<>"'\[\]()]+)?/g;
      let cursor = 0;
      for (const match of node.value.matchAll(pattern)) {
        if (match.index > cursor)
          parts.push({ type: 'text', value: node.value.slice(cursor, match.index) });
        const destination = match[0].replace(/[.,;:!?]+$/, '');
        parts.push({
          type: 'element',
          tagName: 'a',
          properties: { href: destination },
          children: [{ type: 'text', value: destination }],
        });
        if (destination.length < match[0].length)
          parts.push({ type: 'text', value: match[0].slice(destination.length) });
        cursor = match.index + match[0].length;
      }
      if (!parts.length) return;
      if (cursor < node.value.length) parts.push({ type: 'text', value: node.value.slice(cursor) });
      parent.children.splice(index, 1, ...parts);
      return index + parts.length;
    });
  };
}
