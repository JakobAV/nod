import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  archive,
  area,
  areaEntries,
  fits,
  factSchema,
  foldQuote,
  line,
  lines,
  locate,
  pathOf,
  same,
  slugFor,
  unsafe,
  versionHistory,
  type Entry,
  type Tree,
} from './memory-tree.ts';

const ordinals = z.array(z.number().int()).min(1);
const support = lines().optional().catch(undefined);

const reflectOp = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('add'),
    area,
    slug: z.string(),
    text: lines(),
    abstract: line(120).optional().catch(undefined),
    expires: z.iso.date().optional().catch(undefined),
    m: ordinals,
    quote: support,
    sensitive: z.boolean(),
    fact: factSchema.optional().catch(undefined),
    replaces: z.array(z.string()).max(8).optional(),
  }),
  z.object({
    op: z.literal('archive'),
    path: z.string(),
    reason: z.enum(['obsolete', 'contradicted']),
    m: ordinals,
    quote: support,
  }),
]);

const union = (...lists: string[][]) => [...new Set(lists.flat())].slice(-5);
const subset = (a: string[], b: string[]) => a.every((key) => b.includes(key));
const fingerprint = (path: string, group: string[]) =>
  createHash('sha256')
    .update(JSON.stringify([path, group]))
    .digest('hex');

export type Rejection = 'invalid' | 'source' | 'quote' | 'secret' | 'full' | 'stale';

export function applyOps(
  tree: Tree,
  raw: unknown[],
  messages: Array<{ id: string; text: string }>,
  now: string,
  origin: 'inferred' | 'stated' = 'inferred',
  snapshot: readonly Entry[] = tree.entries,
) {
  const expected = new Map(snapshot.map((entry) => [pathOf(entry), entry]));
  const changed = (path: string) => !isDeepStrictEqual(expected.get(path), locate(tree, path));
  const applied: Array<{ operation: 'archive' | 'save'; path: string; text: string }> = [];
  const rejected: Rejection[] = [];
  const ops = raw.flatMap((item) => {
    const parsed = reflectOp.safeParse(item);
    if (parsed.success) return [parsed.data];
    rejected.push('invalid');
    return [];
  });
  const replace = (
    op: Extract<z.infer<typeof reflectOp>, { op: 'add' }>,
    saved: Entry,
    created: boolean,
    cited: typeof messages,
    quoted: typeof messages,
  ) => {
    if (!op.replaces?.length) return true;
    const target = pathOf(saved);
    const texts = (items: typeof messages) =>
      [...new Set(items.map(({ text }) => foldQuote(text)))].sort();
    const support = texts(quoted.length ? quoted : cited);
    const fresh = (history: Entry['corrections'], key?: string) => {
      const known = new Set(
        history?.flatMap((prior) =>
          typeof prior !== 'string' && (!key || prior.target === key) ? (prior.messages ?? []) : [],
        ),
      );
      const unseen = ({ id }: { id: string }) => !known.has(id);
      return quoted.some(unseen) || cited.every(unseen);
    };
    const citations = texts(cited);
    const messageIds = [...new Set(cited.map(({ id }) => id))];
    for (const previous of op.replaces) {
      const entry = locate(tree, previous);
      if (!entry || previous === target) continue;
      if (entry.revision) {
        const history = [...versionHistory(tree, entry, 'replay')].flatMap((item) =>
          item !== entry && item.corrections ? item.corrections : [],
        );
        if (!fresh(history)) return false;
      }
      if (origin === 'inferred' && entry.origin !== 'inferred') continue;
      const correction = {
        cited: fingerprint(previous, citations),
        support: support.map((text) => fingerprint(previous, [text])),
        target: fingerprint(previous, [entry.text]),
        messages: messageIds,
      };
      const newSupport = fresh(saved.corrections, correction.target);
      const repeated = saved.corrections?.some((prior) => {
        if (typeof prior === 'string')
          return (
            prior === correction.cited ||
            prior === fingerprint(previous, support) ||
            correction.support.includes(prior)
          );
        if (prior.target === correction.target && prior.messages && newSupport) return false;
        return (
          prior.cited === correction.cited ||
          subset(prior.support, correction.support) ||
          subset(correction.support, prior.support)
        );
      });
      if (repeated) continue;
      const single =
        created &&
        op.replaces.length === 1 &&
        !ops.some(
          (other) => other !== op && other.op === 'add' && other.replaces?.includes(previous),
        );
      archive(tree, entry, 'superseded', now, saved, single ? 'replace' : 'merge');
      saved.corrections = [...(saved.corrections ?? []), correction];
      applied.push({ operation: 'archive', path: previous, text: entry.text });
    }
    return true;
  };
  for (const op of [
    ...ops.filter(({ op }) => op === 'archive'),
    ...ops.filter(({ op }) => op === 'add'),
  ]) {
    const cited = op.m.flatMap((n) => messages[n - 1] ?? []);
    const quote = op.quote && foldQuote(op.quote).trim() ? op.quote : undefined;
    const quoted = quote ? cited.filter((m) => foldQuote(m.text).includes(foldQuote(quote))) : [];
    if (!cited.length) {
      rejected.push('source');
      continue;
    }
    if (origin === 'inferred' && !quoted.length) {
      rejected.push('quote');
      continue;
    }
    if (unsafe(op.quote)) {
      rejected.push('secret');
      continue;
    }
    const evidence = quoted.length ? quoted : cited;
    const sources = union(evidence.map((m) => m.id));
    const kept = quoted.length && quote && quote.length <= 400 ? quote : undefined;
    const targets = op.op === 'archive' ? [op.path] : op.replaces;
    if (targets?.some(changed)) {
      rejected.push('stale');
      continue;
    }
    if (op.op === 'archive') {
      const entry = locate(tree, op.path);
      if (!entry || (origin === 'inferred' && entry.origin !== 'inferred')) continue;
      archive(tree, entry, op.reason, now);
      expected.delete(op.path);
      applied.push({ operation: 'archive', path: op.path, text: entry.text });
      continue;
    }
    if (unsafe(op.text, op.abstract, ...(op.fact?.entities ?? []))) {
      rejected.push('secret');
      continue;
    }
    if (origin === 'inferred' && op.sensitive && !tree.sensitive) continue;
    const match = areaEntries(tree, op.area).find((entry) => same(entry.text, op.text));
    const previous = { entries: tree.entries, archive: tree.archive, applied: applied.length };
    let entry: Entry;
    if (match) {
      if (origin === 'inferred' && match.origin !== 'inferred') continue;
      entry = { ...match, sources: union(match.sources, sources), updated: now };
      if (kept) entry.quote = kept;
      if (origin === 'stated') {
        entry.origin = 'stated';
        if (op.expires) entry.expires = op.expires;
      }
      if (op.fact) entry.fact = op.fact;
      tree.entries = tree.entries.map((item) => (item === match ? entry : item));
    } else {
      entry = {
        area: op.area,
        slug: slugFor(tree, op.area, op.slug),
        text: op.text,
        ...(op.abstract ? { abstract: op.abstract } : {}),
        origin,
        updated: now,
        sources,
        ...(kept ? { quote: kept } : {}),
        ...(op.expires ? { expires: op.expires } : {}),
        ...(op.fact ? { fact: op.fact } : {}),
      };
      tree.entries = [...tree.entries, entry];
    }
    const accepted = replace(op, entry, !match, cited, quoted);
    if (!accepted || !fits(tree)) {
      tree.entries = previous.entries;
      tree.archive = previous.archive;
      applied.length = previous.applied;
      if (accepted) rejected.push('full');
      continue;
    }
    const path = pathOf(entry);
    if (match && isDeepStrictEqual(expected.get(path), match)) expected.set(path, entry);
    for (const replaced of op.replaces ?? [])
      if (!locate(tree, replaced)) expected.delete(replaced);
    applied.push({ operation: 'save', path, text: entry.text });
  }
  return { applied, rejected };
}
