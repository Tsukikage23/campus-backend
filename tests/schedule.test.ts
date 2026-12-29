import { expect, it } from 'vitest';
import sharp from 'sharp';
import {
  freeSlots,
  parseRows,
  review,
  readSchedule,
  defaults,
} from '../src/services/schedule.js';

it('merges overlaps, ignores out-of-window lessons and filters short gaps', () => {
  const lessons = [
    ['09:00', '10:00'],
    ['07:30', '08:45'],
    ['09:45', '11:00'],
    ['11:00', '11:15'],
    ['12:00', '13:00'],
    ['20:00', '21:00'],
  ].map(([start, end]) => ({
    day: 'Mon',
    start: start!,
    end: end!,
    label: '',
  }));
  const slots = freeSlots(lessons, {
    start: '08:00',
    end: '12:30',
    minimum: 30,
  });
  expect(slots.filter((s) => s.day === 'Mon')).toEqual([
    { day: 'Mon', start: '11:15', end: '12:00', duration: 45 },
  ]);
  expect(slots.find((s) => s.day === 'Tue')?.duration).toBe(270);
});
it('rejects impossible times and invalid weekdays', () => {
  for (const [day, start, end] of [
    ['Mon', '24:00', '25:00'],
    ['Sun', '09:00', '08:00'],
    ['X', '10:00', '11:00'],
  ]) {
    expect(
      review({ window: defaults, lessons: [{ day, start, end, label: '' }] }),
    ).toBeNull();
  }
});
it('maps theory and lab cells independently, ignoring bare slot codes', () => {
  const rows = [
    ['Theory Start', '08:00', '09:00'],
    ['End', '08:50', '09:50'],
    ['Lab Start', '08:00', '08:51'],
    ['End', '08:50', '09:40'],
    ['MON Theory', 'A1-BCSE101', 'F1'],
    ['Lab', 'L1', 'L2-BCSE201'],
  ];
  expect(
    parseRows(
      rows.map((row, y) =>
        row.map((text, i) => ({ text, x: i * 100, y, height: 12 })),
      ),
    ),
  ).toEqual([
    { day: 'Mon', label: 'A1-BCSE101', start: '08:00', end: '08:50' },
    { day: 'Mon', label: 'L2-BCSE201', start: '08:51', end: '09:40' },
  ]);
});
it('extracts classes from an actual raster image with offline OCR', async () => {
  const image = await sharp(
    Buffer.from(
      '<svg width="1080" height="260" xmlns="http://www.w3.org/2000/svg"><rect width="1080" height="260" fill="white"/><g font-family="Arial" font-size="44"><text x="30" y="90">Monday 09:00 - 10:30 Physics</text><text x="30" y="180">Tuesday 02:00 PM - 03:00 PM Maths</text></g></svg>',
    ),
  )
    .png()
    .toBuffer();
  const result = await readSchedule(image);
  expect(result).toMatchObject([
    { day: 'Mon', start: '09:00', end: '10:30' },
    { day: 'Tue', start: '14:00', end: '15:00' },
  ]);
}, 30000);
it('reads a grid from a screenshot', async () => {
  const grid = [
    ['Start', '08:00', '09:00'],
    ['End', '08:50', '09:50'],
    ['MON', 'Physics', 'F1'],
    ['TUE', 'A1', 'Maths'],
  ];
  const svg =
    '<svg width="1050" height="440" xmlns="http://www.w3.org/2000/svg"><rect width="1050" height="440" fill="white"/>' +
    grid
      .map((row, i) =>
        row
          .map(
            (v, j) =>
              `<text x="${150 + j * 350}" y="${80 + i * 100}" text-anchor="middle" font-family="Arial" font-size="40">${v}</text>`,
          )
          .join(''),
      )
      .join('') +
    '</svg>';
  const result = await readSchedule(
    await sharp(Buffer.from(svg)).png().toBuffer(),
  );
  expect(result).toMatchObject([
    { day: 'Mon', start: '08:00', end: '08:50' },
    { day: 'Tue', start: '09:00', end: '09:50' },
  ]);
}, 30000);

it('uses highlighted Vellore cells and separate lab timings even without OCR labels', async () => {
  const { vtopGrid } = await import('../src/services/vtop.js');
  const { days } = await import('../src/services/schedule.js');
  const svg =
    '<svg width="1600" height="900" xmlns="http://www.w3.org/2000/svg"><rect width="1600" height="900" fill="#181a1b"/><rect x="300" y="250" width="100" height="50" fill="#8a031a"/><rect x="900" y="300" width="100" height="50" fill="#8a031a"/>' +
    Array.from(
      { length: 19 },
      (_, i) =>
        '<rect width="1600" height="2" y="' +
        Math.min(898, i * 50) +
        '" fill="#2c6789"/>',
    ).join('') +
    Array.from(
      { length: 16 },
      (_, i) =>
        '<rect height="900" width="2" x="' +
        Math.min(1598, (i + 1) * 100) +
        '" fill="#2c6789"/>',
    ).join('') +
    '</svg>';
  const grid = await vtopGrid(
    await sharp(Buffer.from(svg)).png().toBuffer(),
    days,
  );
  expect(grid?.lessons([])).toMatchObject([
    { day: 'Mon', start: '08:51', end: '09:40' },
    { day: 'Tue', start: '14:00', end: '14:50' },
  ]);
});

it('expands recurring Vellore theory and paired lab slots', async () => {
  const { slotCatalog } = await import('../src/services/vtop.js');
  const catalog = slotCatalog([
    'Mon',
    'Tue',
    'Wed',
    'Thu',
    'Fri',
    'Sat',
    'Sun',
  ]);
  expect(catalog.A2).toMatchObject([
    { day: 'Mon', start: '14:00' },
    { day: 'Wed', start: '15:00' },
  ]);
  expect(catalog.TA2).toMatchObject([{ day: 'Fri', start: '16:00' }]);
  expect(catalog.L1).toMatchObject([
    { day: 'Mon', start: '08:00', end: '08:50' },
  ]);
  expect(catalog.L2).toMatchObject([
    { day: 'Mon', start: '08:51', end: '09:40' },
  ]);
  expect(catalog.L94).toMatchObject([
    { day: 'Sun', start: '18:31', end: '19:20' },
  ]);
  expect(catalog.L61).toBeUndefined();
});
