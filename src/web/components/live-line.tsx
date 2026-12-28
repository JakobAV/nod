import { useEffect, useId, useRef, useState } from 'react';
import type { Activity } from '../../shared/contracts';
import { CheckIcon, CaretDownIcon } from '../ui/common-icons';
import './live-line.css';

const htmlEntities = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);

function decodeCodePoint(code: number, fallback: string) {
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
    ? String.fromCodePoint(code)
    : fallback;
}

function decodeEntity(match: string, body: string) {
  if (body.startsWith('#x') || body.startsWith('#X')) {
    return decodeCodePoint(Number.parseInt(body.slice(2), 16), match);
  }
  if (body.startsWith('#')) {
    return decodeCodePoint(Number(body.slice(1)), match);
  }
  return htmlEntities.get(body.toLowerCase()) ?? match;
}

function plainText(value: string) {
  const codeSpans: string[] = [];
  const protectedCode = value.replace(/`([^`]+)`/g, (_match, inner: string) => {
    const index = codeSpans.push(inner) - 1;
    return `\u0000CODE${index}\u0000`;
  });
  return protectedCode
    .replace(/!?\[([^\]]*)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, '$1')
    .replace(/^\s{0,3}(?:>\s?)+/gm, '')
    .replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\*\*([^*]+?)\*\*/g, '$1')
    .replace(/__([^_]+?)__/g, '$1')
    .replace(/~~([^~]+?)~~/g, '$1')
    .replace(/(^|[\s(])\*([^\s*](?:[^*]*?[^\s*])?)\*(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/(^|[\s(])_([^\s_](?:[^_]*?[^\s_])?)_(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!~|&<>])/g, '$1')
    .replace(/&([a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/g, decodeEntity)
    .replace(/\u0000CODE(\d+)\u0000/g, (_match, index: string) => codeSpans[Number(index)] ?? '')
    .trim();
}

const quietMinutes = (since: string) => Math.floor((Date.now() - Date.parse(since)) / 60_000);

const idleWords = [
  'Nodding along…',
  'Nodding thoughtfully…',
  'Connecting the nodes…',
  'Wiring it up…',
  'Untangling the wires…',
  'Plugging in…',
  'Workflowing…',
  'Tracing the flow…',
  'Following the thread…',
  'Joining the dots…',
  'Lining up the dominoes…',
  'Lining things up…',
  'Sketching a plan…',
  'Doodling on a napkin…',
  'Mapping it out…',
  'Picking a path…',
  'Rummaging…',
  'Sorting the pile…',
  'Shuffling the deck…',
  'Squinting at the details…',
  'Reading between the lines…',
  'Turning it over…',
  'Weighing it up…',
  'Chasing a hunch…',
  'Putting two and two together…',
  'Counting on fingers…',
  'Rolling up sleeves…',
  'Looking under the hood…',
  'Dusting off the toolbox…',
  'Warming up the gears…',
  'Oiling the cogs…',
  'Flipping switches…',
  'Tuning in…',
  'Humming quietly…',
  'Untying knots…',
  'Nudging the pieces…',
  'Polishing the plan…',
  'Gathering threads…',
  'Finding the right drawer…',
  'Fitting the puzzle together…',
];

function useQuietMinutes(since: string, enabled: boolean) {
  const [minutes, setMinutes] = useState(() => quietMinutes(since));
  useEffect(() => {
    setMinutes(quietMinutes(since));
    if (!enabled) return;
    const timer = setInterval(() => setMinutes(quietMinutes(since)), 15_000);
    return () => clearInterval(timer);
  }, [since, enabled]);
  return enabled && minutes > 0 ? minutes : 0;
}

function useIdleWord(enabled: boolean) {
  const [order] = useState(() => {
    const words = [...idleWords];
    for (let index = words.length - 1; index > 0; index--) {
      const pick = Math.floor(Math.random() * (index + 1));
      [words[index], words[pick]] = [words[pick]!, words[index]!];
    }
    return words;
  });
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setIndex((current) => (current + 1) % order.length), 2500);
    return () => clearInterval(timer);
  }, [enabled, order]);
  return order[index]!;
}

export function LiveLine({
  item,
  quiet = true,
  history = true,
  clipped = false,
}: {
  item?: Activity;
  quiet?: boolean;
  history?: boolean;
  clipped?: boolean;
}) {
  const labelId = useId();
  const label = useRef<HTMLSpanElement>(null);
  const step = item?.step?.trim();
  const site = item?.doing === 'tool' ? item.site : null;
  const minutes = useQuietMinutes(item?.quietSince ?? '', quiet && Boolean(item));
  const work =
    item?.doing === 'tool'
      ? item.tool
      : item?.doing === 'model' && minutes && item.model
        ? `Waiting for ${item.model}`
        : undefined;
  const described = step || (site && `Using ${site}`) || work;
  const queued = item?.doing === 'queued';
  const word = useIdleWord(!described && !queued);
  const meta = [step ? site || work : null, minutes ? `${minutes} min` : null]
    .filter(Boolean)
    .join(' · ');
  useEffect(() => {
    if (label.current) label.current.title = described ? (label.current.textContent ?? '') : '';
  }, [described, meta]);
  const current = (
    <span
      className="live-line-current"
      data-clipped={clipped || undefined}
      id={labelId}
      role="status"
      ref={label}
    >
      {described ? (
        plainText(described)
      ) : queued ? (
        'Working…'
      ) : (
        <>
          <span className="sr-only">Working…</span>
          <span aria-hidden="true">{word}</span>
        </>
      )}
      {meta && ` · ${meta}`}
    </span>
  );
  const recent = item?.recent ?? [];
  if (!history || !item || !(recent.length || (clipped && described))) return current;
  return (
    <details className="live-line" key={item.turnId}>
      <summary aria-labelledby={labelId}>
        {current}
        <CaretDownIcon size="sm" aria-hidden="true" />
      </summary>
      {recent.length > 0 && (
        <ol aria-label="Recent completed activity">
          {recent.map((entry) => (
            <li key={entry.id}>
              <CheckIcon size="xs" aria-hidden="true" />
              <span>
                {plainText(entry.summary)}
                {entry.site && <span className="live-line-site"> · {entry.site}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </details>
  );
}
