import type { Artifact } from '../../shared/contracts';
import { api } from './api';
import { csvDelimiter } from './convert';

const plainNumber = /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/;
const percentNumber = /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?%$/;
const isoDateTime = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
const timeOnly = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([ap]m))?$/i;
const unsupportedXlsxEntry =
  /^xl\/(?:charts|drawings|media|pivotTables|pivotCache|slicers|timelines|tables|activeX|embeddings|threadedComments)\/|^xl\/(?:vbaProject\.bin|comments\d*\.xml)$/i;

export function cellKey(sheet: number, row: number, col: number) {
  return `${sheet}:${row}:${col}`;
}

export function parseCellKey(key: string): [number, number, number] {
  const [sheet, row, col] = key.split(':').map(Number);
  return [sheet, row, col];
}

export function isEditableSheet(kind: string, name: string, mimeType: string) {
  if (kind === 'csv') return true;
  if (kind === 'spreadsheet')
    return /\.xlsx$/i.test(name) || mimeType.toLowerCase().includes('spreadsheetml.sheet');
  return false;
}

export function isValidUtf8(buffer: ArrayBuffer): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

export function isDateNumberFormat(format: unknown): boolean {
  if (typeof format !== 'string' || !format) return false;
  const cleaned = format.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
  return /[ymdhs]/i.test(cleaned) && !/[#0?%]/.test(cleaned.replace(/[ymdhs]/gi, ''));
}

export function isPercentNumberFormat(format: unknown): boolean {
  if (typeof format !== 'string' || !format) return false;
  return format.replace(/"[^"]*"|\\./g, '').includes('%');
}

export async function hasUnsupportedXlsxParts(buffer: ArrayBuffer): Promise<boolean> {
  try {
    const { unzipSync } = await import('fflate');
    let unsupported = false;
    const sheets: Record<string, Uint8Array> = unzipSync(new Uint8Array(buffer), {
      filter: (file) => {
        if (unsupportedXlsxEntry.test(file.name)) {
          unsupported = true;
          return false;
        }
        return /^xl\/worksheets\/sheet\d+\.xml$/i.test(file.name);
      },
    });
    if (unsupported) return true;
    const decoder = new TextDecoder();
    for (const xmlBytes of Object.values(sheets)) {
      const xml = decoder.decode(xmlBytes);
      if (xml.includes('<conditionalFormatting') || xml.includes('<dataValidations')) return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function parseAllCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let cellStarted = false;
  let quoted = false;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 2;
      } else if (char === '"') {
        quoted = false;
        index += 1;
      } else {
        cell += char;
        index += 1;
      }
      continue;
    }
    if (char === '"' && !cell && !cellStarted) {
      quoted = true;
      cellStarted = true;
      index += 1;
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
      cellStarted = false;
      index += 1;
    } else if (char === '\r' || char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      cellStarted = false;
      index += char === '\r' && text[index + 1] === '\n' ? 2 : 1;
    } else {
      cell += char;
      cellStarted = true;
      index += 1;
    }
  }
  if (cellStarted || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function serializeCsv(
  rows: string[][],
  delimiter: string,
  bom = false,
  lineEnding: '\n' | '\r\n' = '\n',
  trailingNewline = false,
): Uint8Array {
  const escape = (value: string) =>
    value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r')
      ? `"${value.replaceAll('"', '""')}"`
      : value;
  const joined = rows.map((row) => row.map(escape).join(delimiter)).join(lineEnding);
  const content = trailingNewline && rows.length ? `${joined}${lineEnding}` : joined;
  return new TextEncoder().encode((bom ? '\uFEFF' : '') + content);
}

export function applyCsvEdits(
  text: string,
  name: string,
  mimeType: string,
  edits: ReadonlyMap<string, string>,
  addedRows = 0,
  addedCols = 0,
  preserveBom?: boolean,
): Uint8Array {
  const bom = preserveBom ?? text.startsWith('\uFEFF');
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const lineEnding: '\n' | '\r\n' = body.includes('\r\n') ? '\r\n' : '\n';
  const trailingNewline = body.endsWith('\n') || body.endsWith('\r');
  const delimiter = csvDelimiter(body, name, mimeType);
  const rows = parseAllCsvRows(body, delimiter);
  let baseWidth = 0;
  for (const row of rows) {
    if (row.length > baseWidth) baseWidth = row.length;
  }
  const targetWidth = baseWidth + addedCols;
  for (let i = 0; i < addedRows; i += 1) rows.push(Array(targetWidth).fill(''));
  if (addedCols > 0) {
    for (const row of rows) while (row.length < targetWidth) row.push('');
  }
  for (const [key, value] of edits) {
    const [sheet, r, c] = parseCellKey(key);
    if (sheet !== 0 || r < 0 || c < 0) continue;
    while (rows.length <= r) rows.push(Array(targetWidth).fill(''));
    while (rows[r].length <= c) rows[r].push('');
    rows[r][c] = value;
  }
  return serializeCsv(rows, delimiter, bom, lineEnding, trailingNewline);
}

export function formatExcelDate(value: number | Date, format: unknown, date1904 = false): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const formatText =
    typeof format === 'string' ? format.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '') : '';
  const hasTimeFormat = /[hs]/i.test(formatText);
  const hasDateFormat = /[yd]/i.test(formatText);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    if (value >= 0 && value < 1 && (hasTimeFormat || !hasDateFormat)) {
      const totalSeconds = Math.round(value * 86_400);
      const hours = Math.floor(totalSeconds / 3600) % 24;
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;
      return seconds
        ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
        : `${pad(hours)}:${pad(minutes)}`;
    }
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const date = new Date(epoch + Math.round(value * 86_400_000));
    const ymd = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
    const hours = date.getUTCHours();
    const minutes = date.getUTCMinutes();
    const seconds = date.getUTCSeconds();
    if (!hasTimeFormat && hours === 0 && minutes === 0 && seconds === 0) return ymd;
    const hms = seconds
      ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
      : `${pad(hours)}:${pad(minutes)}`;
    return `${ymd} ${hms}`;
  }
  const ymd = `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  const hours = value.getUTCHours();
  const minutes = value.getUTCMinutes();
  const seconds = value.getUTCSeconds();
  if (!hasTimeFormat && hours === 0 && minutes === 0 && seconds === 0) return ymd;
  const hms = seconds
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(hours)}:${pad(minutes)}`;
  return `${ymd} ${hms}`;
}

function parseDateTimeSerial(value: string, date1904 = false): number | null {
  const trimmed = value.trim();
  const dt = isoDateTime.exec(trimmed);
  if (dt) {
    const year = Number(dt[1]);
    const month = Number(dt[2]);
    const day = Number(dt[3]);
    const hours = dt[4] !== undefined ? Number(dt[4]) : 0;
    const minutes = dt[5] !== undefined ? Number(dt[5]) : 0;
    const seconds = dt[6] !== undefined ? Number(dt[6]) : 0;
    if (hours > 23 || minutes > 59 || seconds > 59) return null;
    const utc = Date.UTC(year, month - 1, day, hours, minutes, seconds);
    const check = new Date(utc);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    )
      return null;
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    return (utc - epoch) / 86_400_000;
  }
  const tm = timeOnly.exec(trimmed);
  if (tm) {
    let hours = Number(tm[1]);
    const minutes = Number(tm[2]);
    const seconds = tm[3] !== undefined ? Number(tm[3]) : 0;
    const meridiem = tm[4]?.toLowerCase();
    if (minutes > 59 || seconds > 59) return null;
    if (meridiem) {
      if (hours < 1 || hours > 12) return null;
      if (meridiem === 'pm' && hours !== 12) hours += 12;
      if (meridiem === 'am' && hours === 12) hours = 0;
    } else if (hours > 23) {
      return null;
    }
    return (hours * 3600 + minutes * 60 + seconds) / 86_400;
  }
  return null;
}

export async function applyWorkbookEdits(
  buffer: ArrayBuffer,
  edits: ReadonlyMap<string, string>,
  addedRows: ReadonlyMap<number, number> = new Map(),
  addedCols: ReadonlyMap<number, number> = new Map(),
): Promise<Uint8Array> {
  const { read, utils, write } = await import('@e965/xlsx');
  const workbook = read(buffer, {
    type: 'array',
    cellStyles: true,
    cellFormula: true,
    cellNF: true,
    cellDates: true,
  });
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const touched = new Set<number>([...addedRows.keys(), ...addedCols.keys()]);
  for (const key of edits.keys()) touched.add(parseCellKey(key)[0]);
  for (const sheetIndex of touched) {
    const sheetName = workbook.SheetNames[sheetIndex];
    if (!sheetName) continue;
    const sheet = workbook.Sheets[sheetName];
    const range = sheet['!ref']
      ? utils.decode_range(sheet['!ref'])
      : { s: { r: 0, c: 0 }, e: { r: -1, c: -1 } };
    const extraRows = addedRows.get(sheetIndex) ?? 0;
    const extraCols = addedCols.get(sheetIndex) ?? 0;
    if (extraRows > 0) {
      range.e.r = Math.max(0, range.e.r + extraRows);
      if (range.e.c < 0) range.e.c = 0;
    }
    if (extraCols > 0) {
      range.e.c = Math.max(0, range.e.c + extraCols);
      if (range.e.r < 0) range.e.r = 0;
    }
    for (const [key, value] of edits) {
      const [index, r, c] = parseCellKey(key);
      if (index !== sheetIndex || r < 0 || c < 0) continue;
      if (range.e.r < 0 || range.e.c < 0) {
        range.s = { r, c };
        range.e = { r, c };
      } else {
        if (r < range.s.r) range.s.r = r;
        if (c < range.s.c) range.s.c = c;
        if (r > range.e.r) range.e.r = r;
        if (c > range.e.c) range.e.c = c;
      }
      const address = utils.encode_cell({ r, c });
      const previous = sheet[address];
      if (value === '') {
        delete sheet[address];
        continue;
      }
      const style: Record<string, unknown> = {};
      if (previous?.s !== undefined) style.s = previous.s;
      const previousFormat = previous?.z;
      const previousDate = previous?.t === 'd' || isDateNumberFormat(previousFormat);
      const previousPercent = isPercentNumberFormat(previousFormat);
      if (previousDate) {
        const serial = parseDateTimeSerial(value, date1904);
        if (serial !== null) {
          const dateFormat = isDateNumberFormat(previousFormat)
            ? previousFormat
            : timeOnly.test(value.trim())
              ? 'hh:mm'
              : value.includes(':')
                ? 'yyyy-mm-dd hh:mm'
                : 'yyyy-mm-dd';
          sheet[address] = {
            ...style,
            z: dateFormat,
            t: 'n',
            v: serial,
          };
          continue;
        }
      }
      if (percentNumber.test(value)) {
        sheet[address] = {
          ...style,
          z: previousPercent && typeof previousFormat === 'string' ? previousFormat : '0%',
          t: 'n',
          v: Number(value.slice(0, -1)) / 100,
        };
      } else if (plainNumber.test(value)) {
        sheet[address] = {
          ...style,
          ...(previousFormat !== undefined && !previousDate ? { z: previousFormat } : {}),
          t: 'n',
          v: Number(value),
        };
      } else if (previous?.t === 'b' && /^(?:true|false)$/i.test(value.trim())) {
        sheet[address] = { ...style, t: 'b', v: value.trim().toLowerCase() === 'true' };
      } else {
        sheet[address] = { ...style, t: 's', v: value };
      }
    }
    if (range.e.r >= 0 && range.e.c >= 0) sheet['!ref'] = utils.encode_range(range);
  }
  return new Uint8Array(write(workbook, { type: 'array', bookType: 'xlsx' }));
}

export async function saveEditedArtifact(
  id: string,
  name: string,
  mimeType: string,
  bytes: Uint8Array,
): Promise<Artifact> {
  const form = new FormData();
  form.append(
    'file',
    new File([new Uint8Array(bytes)], name, { type: mimeType || 'application/octet-stream' }),
  );
  return api<Artifact>(`/api/artifacts/${id}`, { method: 'PUT', body: form });
}
