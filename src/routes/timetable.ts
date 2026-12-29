import { Router, raw } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  days,
  defaults,
  freeSlots,
  readSchedule,
  review,
  type Lesson,
} from '../services/schedule.js';
import { slotCatalog } from '../services/vtop.js';
import sharp from 'sharp';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';

export const timetable = Router();
timetable.use(requireAuth, requireRole('STUDENT'));
timetable.get('/slots', (_req, res) => {
  res.json(slotCatalog(days));
});
timetable.get('/', async (req, res) => {
  const data = await prisma.timetable.findUnique({
    where: { userId: req.user!.id },
  });
  if (!data?.image) {
    res.sendStatus(404);
    return;
  }
  res.type('image/png').send(Buffer.from(data.image));
});
timetable.post(
  '/',
  rateLimit({ windowMs: 60000, limit: 6, keyGenerator: (req) => req.user!.id }),
  raw({ type: ['image/png', 'image/jpeg'], limit: '5mb', inflate: false }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body)) {
      res.status(415).json({ error: 'Choose a PNG or JPEG.' });
      return;
    }
    let image: Buffer;
    try {
      const input = sharp(req.body, {
        limitInputPixels: 12000000,
        failOn: 'warning',
      });
      const { format, pages } = await input.metadata();
      if (
        !['png', 'jpeg'].includes(format) ||
        !req.is('image/' + format) ||
        (pages ?? 1) !== 1
      )
        throw Error();
      image = await input
        .rotate()
        .resize({
          width: 3200,
          height: 3200,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .png()
        .toBuffer();
      if (image.length > 12000000) throw Error();
    } catch {
      res.status(422).json({
        error: 'Invalid or oversized image. Try a smaller screenshot.',
      });
      return;
    }
    const userId = req.user!.id;
    let lessons: Lesson[] = [];
    try {
      lessons = await readSchedule(image);
    } catch (err) {
      if (err instanceof Error && 'statusCode' in err) throw err;
      console.warn('Timetable OCR unavailable. Manual entry enabled.');
    }
    const data = {
      image: new Uint8Array(image),
      schedule: { lessons, window: defaults, confirmed: false },
    };
    await prisma.timetable.upsert({
      where: { userId },
      create: { ...data, userId },
      update: data,
      select: { userId: true },
    });
    res.sendStatus(204);
  },
);
timetable.delete('/', async (req, res) => {
  await prisma.timetable.deleteMany({ where: { userId: req.user!.id } });
  res.sendStatus(204);
});

timetable.get('/schedule', async (req, res) => {
  const record = await prisma.timetable.findUnique({
    where: { userId: req.user!.id },
    select: { schedule: true, updatedAt: true },
  });
  if (!record) {
    res.json(null);
    return;
  }
  const schedule = record.schedule as {
    lessons: Lesson[];
    window: typeof defaults;
    confirmed: boolean;
  } | null;
  res.json({
    version: record.updatedAt,
    ...schedule,
    slots: schedule?.confirmed
      ? freeSlots(schedule.lessons, schedule.window)
      : [],
  });
});

timetable.patch('/schedule', async (req, res) => {
  const schedule = review(req.body);
  const version = req.body?.version;
  if (schedule && version === null) {
    if (!schedule.lessons.length) {
      res.status(400).json({ error: 'Add at least one class.' });
      return;
    }
    const result = await prisma.timetable.createMany({
      data: [{ userId: req.user!.id, schedule }],
      skipDuplicates: true,
    });
    if (!result.count) {
      res
        .status(409)
        .json({ error: 'A timetable already exists. Refresh before editing.' });
      return;
    }
    res.sendStatus(204);
    return;
  }
  if (
    !schedule ||
    typeof version !== 'string' ||
    !Number.isFinite(Date.parse(version))
  ) {
    res.status(400).json({
      error: 'Check each weekday, start and end time, and minimum gap.',
    });
    return;
  }
  const result = await prisma.timetable.updateMany({
    where: { userId: req.user!.id, updatedAt: new Date(version) },
    data: { schedule },
  });
  if (!result.count) {
    res
      .status(409)
      .json({ error: 'Timetable changed. Refresh before saving.' });
    return;
  }
  res.sendStatus(204);
});

timetable.post(
  '/parse',
  rateLimit({ windowMs: 60000, limit: 3, keyGenerator: (req) => req.user!.id }),
  async (req, res) => {
    const userId = req.user!.id;
    const record = await prisma.timetable.findUnique({ where: { userId } });
    if (!record?.image || record.schedule !== null) {
      res.status(409).json({ error: 'Refresh to load the current timetable.' });
      return;
    }
    const lessons = await readSchedule(Buffer.from(record.image));
    const result = await prisma.timetable.updateMany({
      where: { userId, updatedAt: record.updatedAt },
      data: { schedule: { lessons, window: defaults, confirmed: false } },
    });
    if (!result.count) {
      res.status(409).json({
        error: 'Timetable changed while reading. Refresh to continue.',
      });
      return;
    }
    res.sendStatus(204);
  },
);
