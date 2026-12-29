import { Router, raw } from 'express';
import { rateLimit } from 'express-rate-limit';
import sharp from 'sharp';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';

export const timetable = Router();
timetable.use(requireAuth, requireRole('STUDENT'));
timetable.get('/', async (req, res) => {
  const data = await prisma.timetable.findUnique({
    where: { userId: req.user!.id },
  });
  if (!data) {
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
      res
        .status(422)
        .json({
          error: 'Invalid or oversized image. Try a smaller screenshot.',
        });
      return;
    }
    const userId = req.user!.id;
    const data = { image: new Uint8Array(image) };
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
