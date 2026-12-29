import { vtopGrid } from './vtop.js';
import sharp from 'sharp';
import { createWorker, PSM } from 'tesseract.js';
const english = require('@tesseract.js-data/eng');

export const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export type Lesson = { day: string; start: string; end: string; label: string };
type Window = { start: string; end: string; minimum: number };
export const defaults: Window = { start: '08:00', end: '19:00', minimum: 30 };
const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
const clock = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') +
  ':' +
  String(n % 60).padStart(2, '0');
function range(v: unknown): v is { start: string; end: string } {
  if (!v || typeof v !== 'object' || !('start' in v) || !('end' in v))
    return false;
  const valid = (x: unknown): x is string =>
    typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x);
  return valid(v.start) && valid(v.end) && v.start < v.end;
}
export function review(input: { lessons?: unknown; window?: unknown }) {
  const { lessons, window: w } = input ?? {};
  if (
    !Array.isArray(lessons) ||
    lessons.length > 160 ||
    !range(w) ||
    !('minimum' in w) ||
    typeof w.minimum !== 'number' ||
    !Number.isInteger(w.minimum) ||
    w.minimum < 1 ||
    w.minimum > 1440
  )
    return null;
  const clean: Lesson[] = [];
  for (const l of lessons) {
    if (
      !l ||
      !days.includes(l.day) ||
      typeof l.label !== 'string' ||
      l.label.length > 100 ||
      l.label.includes('\0') ||
      !range(l)
    )
      return null;
    clean.push({
      day: (l as Lesson).day,
      label: (l as Lesson).label.trim(),
      start: l.start,
      end: l.end,
    });
  }
  return {
    lessons: clean,
    window: { start: w.start, end: w.end, minimum: w.minimum },
    confirmed: true,
  };
}
export function freeSlots(lessons: Lesson[], window: Window) {
  const slots: { day: string; start: string; end: string; duration: number }[] =
    [];
  for (const day of days) {
    let cursor = minutes(window.start);
    const stop = minutes(window.end);
    function gap(to: number) {
      const duration = to - cursor;
      if (duration >= window.minimum)
        slots.push({ day, start: clock(cursor), end: clock(to), duration });
    }
    for (const l of lessons
      .filter((l) => l.day === day)
      .sort((a, b) => a.start.localeCompare(b.start))) {
      if (minutes(l.start) >= stop) break;
      gap(minutes(l.start));
      cursor = Math.max(cursor, minutes(l.end));
    }
    gap(stop);
  }
  return slots;
}

type Word = { text: string; x: number; y: number; height: number };
const timePattern = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*([ap]\.?m\.?)?(?!\d)/gi;
function times(s: string) {
  return Array.from(s.matchAll(timePattern), (m) => {
    const hour = Number(m[1]),
      period = m[3]?.toLowerCase();
    const h = period ? (hour % 12) + (period.startsWith('p') ? 12 : 0) : hour;
    return clock(h * 60 + Number(m[2]));
  });
}
function weekday(text: string) {
  const key = text
    .match(
      /\b(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/i,
    )?.[1]
    ?.slice(0, 3)
    .toLowerCase();
  return days.find((d) => d.toLowerCase() === key);
}
export function parseRows(rows: Word[][]) {
  const result: Lesson[] = [];
  function add(day: string, start: string, end: string, label: string) {
    const lesson = { day, start, end, label: label.trim().slice(0, 100) };
    if (
      range(lesson) &&
      !result.some((l) => l.day === day && l.start === start && l.end === end)
    )
      result.push(lesson);
  }
  // Match the separate start/end header rows in a timetable by column position.
  type Column = { x: number; start: string; end: string };
  const headers: Column[][] = [];
  let starts: { x: number; time: string }[] = [];
  let day: string | undefined;
  let subrow = 0;
  for (const row of rows) {
    const text = row.map((w) => w.text).join(' ');
    const found = weekday(text);
    const ts = times(text);
    const cells = row.flatMap((w) =>
      times(w.text).map((time) => ({ x: w.x, time })),
    );
    if (!found && !day && cells.length >= 2) {
      const inline = row
        .map((w) => ({ x: w.x, t: times(w.text) }))
        .filter((c) => c.t.length === 2);
      if (inline.length >= 2) {
        headers.push(
          inline.map((c) => ({ x: c.x, start: c.t[0]!, end: c.t[1]! })),
        );
        continue;
      }
      if (!starts.length || /start/i.test(text)) {
        starts = cells;
        continue;
      }
      const cols: Column[] = [];
      for (const c of starts) {
        const end = cells.find(
          (v) =>
            Math.abs(v.x - c.x) < Math.max(12, (row[0]?.height ?? 10) * 2) &&
            v.time > c.time,
        );
        if (end) cols.push({ x: c.x, start: c.time, end: end.time });
      }
      if (cols.length) headers.push(cols);
      starts = [];
      continue;
    }
    if (found) {
      day = found;
      subrow = 0;
    }
    if (!day) continue;
    if (ts.length >= 2) {
      const label = text
        .replace(timePattern, '')
        .replace(/\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/gi, '')
        .replace(/^[\s|–—-]+/, '');
      for (let i = 0; i + 1 < ts.length; i += 2)
        add(day, ts[i]!, ts[i + 1]!, label);
      continue;
    }
    const index = /\blab\b/i.test(text) ? 1 : /theory/i.test(text) ? 0 : subrow;
    const columns = headers[index] ?? headers[0];
    subrow++;
    if (!columns) continue;
    for (let i = 0; i < columns.length; i++) {
      const c = columns[i]!;
      const halfLeft =
        (c.x -
          (columns[i - 1]?.x ?? 2 * c.x - (columns[i + 1]?.x ?? c.x + 80))) /
        2;
      const halfRight = columns[i + 1]
        ? (columns[i + 1]!.x - c.x) / 2
        : halfLeft;
      const label = row
        .filter((w) => w.x >= c.x - halfLeft && w.x < c.x + halfRight)
        .map((w) => w.text)
        .join(' ')
        .trim();
      // Empty VTOP slots often contain only a slot code, e.g. A1, TAA2 or L14.
      if (
        !label ||
        /^(?:[-|–—]+|[A-Z]{1,3}\d{1,2}|lunch|break|free|theory|lab)$/i.test(
          label,
        ) ||
        weekday(label)
      )
        continue;
      add(day, c.start, c.end, label);
    }
  }
  return result.slice(0, 160);
}

let busy = false;
export async function readSchedule(image: Buffer) {
  if (busy)
    throw Object.assign(
      new Error('Another timetable is being read. Try again shortly.'),
      { statusCode: 503 },
    );
  busy = true;
  try {
    const grid = await vtopGrid(image, days);
    const input =
      grid?.input ??
      (await sharp(image)
        .flatten({ background: 'white' })
        .greyscale()
        .normalize()
        .png()
        .toBuffer());
    const worker = await createWorker('eng', 1, {
      langPath: english.langPath,
      cacheMethod: 'none',
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
      const { data } = await Promise.race([
        worker.recognize(input, {}, { blocks: true, text: true }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Timetable OCR timeout')),
            45000,
          );
        }),
      ]);
      const words: Word[] = [];
      for (const b of data.blocks ?? [])
        for (const p of b.paragraphs)
          for (const l of p.lines)
            for (const w of l.words) {
              const { x0, x1, y0, y1 } = w.bbox;
              words.push({
                text: w.text,
                x: (x0 + x1) / 2,
                y: (y0 + y1) / 2,
                height: y1 - y0,
              });
            }
      if (grid) return grid.lessons(words);
      const rows: Word[][] = [];
      for (const w of words.sort((a, b) => a.y - b.y)) {
        const last = rows[rows.length - 1],
          first = last?.[0];
        if (
          first &&
          last &&
          w.y - first.y <= Math.max(first.height, w.height) * 0.65
        )
          last.push(w);
        else rows.push([w]);
      }
      return parseRows(rows.map((row) => row.sort((a, b) => a.x - b.x)));
    } finally {
      clearTimeout(timer);
      await worker.terminate();
    }
  } finally {
    busy = false;
  }
}
