import sharp from 'sharp';
import type { Lesson } from './schedule.js';

// Vellore VTOP: four time headers and seven paired theory/lab rows.
// Keep lunch and unused columns in place so afternoon periods stay aligned.
const periods = [
  '08:00-08:50 09:00-09:50 10:00-10:50 11:00-11:50 12:00-12:50 _ _ 14:00-14:50 15:00-15:50 16:00-16:50 17:00-17:50 18:00-18:50 18:51-19:00 19:01-19:50',
  '08:00-08:50 08:51-09:40 09:51-10:40 10:41-11:30 11:40-12:30 12:31-13:20 _ 14:00-14:50 14:51-15:40 15:51-16:40 16:41-17:30 17:40-18:30 18:31-19:20 _',
].map((row) => row.split(' '));

function lines(counts: Uint32Array, threshold: number) {
  const result: number[] = [];
  for (let i = 0; i < counts.length; i++) {
    if (counts[i]! < threshold) continue;
    const from = i;
    while (i + 1 < counts.length && counts[i + 1]! >= threshold) i++;
    result.push(Math.floor((from + i) / 2));
  }
  return result;
}

export async function vtopGrid(image: Buffer, days: string[]) {
  const {
    data,
    info: { width: w, height: h },
  } = await sharp(image)
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const blue = (i: number) =>
    data[i + 2]! > data[i]! + 19 &&
    data[i + 1]! > data[i]! + 11 &&
    data[i + 2]! > data[i + 1]! + 7;
  const rows = new Uint32Array(h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) if (blue(3 * (y * w + x))) rows[y]!++;
  const ys = lines(rows, w * 0.55).slice(-19);
  if (ys.length !== 19) return null;
  const first = ys[0]!,
    last = ys[18]!,
    step = (ys[4]! - first) / 4;
  if (
    step < 8 ||
    ys.slice(1).some((y, i) => y - ys[i]! < step * 0.7 || y - ys[i]! > step * 4)
  )
    return null;
  const cols = new Uint32Array(w);
  for (let y = first; y < last; y++)
    for (let x = 0; x < w; x++) if (blue(3 * (y * w + x))) cols[x]!++;
  const xs = lines(cols, (last - first) * 0.55).slice(-15);
  if (
    xs.length !== 15 ||
    xs.slice(1).some((x, i) => x - xs[i]! < w * 0.02 || x - xs[i]! > w * 0.14)
  )
    return null;
  const mask = Buffer.alloc(w * h, 255);
  const cells: {
    x: number;
    y: number;
    right: number;
    bottom: number;
    lesson: Lesson;
  }[] = [];
  for (let r = 0; r < 14; r++)
    for (let c = 0; c < 14; c++) {
      const period = periods[r % 2]![c]!;
      if (period === '_') continue;
      const x = xs[c]!,
        right = xs[c + 1]!,
        y = ys[r + 4]!,
        bottom = ys[r + 5]!;
      let active = 0;
      for (let j = y + 2; j < bottom - 2; j++)
        for (let k = x + 2; k < right - 2; k++) {
          const offset = 3 * (j * w + k),
            red = data[offset]!,
            green = data[offset + 1]!,
            blue = data[offset + 2]!;
          if (red > green + 50 && red > blue + 40) active++;
        }
      if (active < (right - x) * (bottom - y) * 0.35) continue;
      const [start, end] = period.split('-');
      cells.push({
        x,
        y,
        right,
        bottom,
        lesson: {
          day: days[Math.floor(r / 2)]!,
          start: start!,
          end: end!,
          label: '',
        },
      });
      for (let j = y + 2; j < bottom - 2; j++)
        for (let k = x + 2; k < right - 2; k++) {
          const green = data[3 * (j * w + k) + 1]!;
          mask[j * w + k] = 255 - Math.min(255, Math.round(green * 1.25));
        }
    }
  if (!cells.length) return null;
  const scale = w < 1900 ? 2 : 1;
  return {
    input: await sharp(mask, { raw: { width: w, height: h, channels: 1 } })
      .resize(w * scale)
      .png()
      .toBuffer(),
    lessons(words: { x: number; y: number; text: string }[]) {
      return cells.map(({ x, y, right, bottom, lesson }) => {
        const text = words
          .filter(
            (a) =>
              a.x >= x * scale &&
              a.x < right * scale &&
              a.y >= y * scale &&
              a.y < bottom * scale,
          )
          .map((a) => a.text)
          .join('')
          .toUpperCase()
          .replace(/[^A-Z0-9-]/g, '');
        const code = text.match(/[A-Z]{3,4}\d{3}[A-Z]/)?.[0];
        return { ...lesson, label: code || text.slice(0, 80) || 'Class' };
      });
    },
  };
}

// Columns correspond to the Vellore weekly grid, including blank periods.
// Some weekend codes recur on both days. Keep the day visible in the picker.
const theory = [
  'A1 F1 D1 TB1 TG1 _ _ A2 F2 D2 TB2 TG2 _ V3',
  'B1 G1 E1 TC1 TAA1 _ _ B2 G2 E2 TC2 TAA2 _ V4',
  'C1 A1 F1 V1 V2 _ _ C2 A2 F2 TD2 TBB2 _ V5',
  'D1 B1 G1 TE1 TCC1 _ _ D2 B2 G2 TE2 TCC2 _ V6',
  'E1 C1 TA1 TF1 TD1 _ _ E2 C2 TA2 TF2 TDD2 _ V7',
  'V8 X11 X12 Y11 Y12 _ _ X21 Z21 Y21 W21 W22 _ V9',
  'V10 Y11 Y12 X11 X12 _ _ Y21 Z21 X21 W21 W22 _ V11',
];
export function slotCatalog(days: string[]) {
  const catalog: Record<string, Lesson[]> = {};
  function add(code: string, day: string, period: string) {
    if (code === '_' || period === '_') return;
    const [start, end] = period.split('-');
    (catalog[code] ??= []).push({ day, start: start!, end: end!, label: code });
  }
  days.forEach((day, i) => {
    theory[i]!.split(' ').forEach((code, j) => add(code, day, periods[0]![j]!));
    const first = i < 5 ? 1 + i * 6 : 71 + (i - 5) * 12;
    for (let j = 0; j < 6; j++) {
      add('L' + (first + j), day, periods[1]![j]!);
      add('L' + (first + (i < 5 ? 30 : 6) + j), day, periods[1]![j + 7]!);
    }
  });
  return catalog;
}
