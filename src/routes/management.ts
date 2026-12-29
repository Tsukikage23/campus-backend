import { Router, raw } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { readFlyer, submitFlyer } from '../queues/flyerQueue.js';
import { validateImage } from '../services/flyer.js';

export const management = Router();
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const uploadLimit = rateLimit({ windowMs: 60000, limit: 5, keyGenerator: req => req.user!.id });
const canProcess = requireRole('HOST', 'ADMIN');

management.post('/flyers', requireAuth, canProcess, uploadLimit,
  raw({ type: ['image/png', 'image/jpeg'], limit: '4mb', inflate: false }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body)) {
      res.status(415).json({ error: 'Send a PNG or JPEG image' });
      return;
    }
    const image = await validateImage(req.body, req.get('content-type')!.split(';')[0]!.toLowerCase())
      .catch(() => null);
    if (!image) {
      res.status(422).json({ error: 'Invalid image or exceeds 8 megapixels' });
      return;
    }
    const id = await submitFlyer(req.user!.id, image);
    res.location('/flyers/' + id).status(202).json({ id });
  });

management.get('/flyers/:id', requireAuth, canProcess, async (req, res) => {
  const job = typeof req.params.id === "string" && uuid.test(req.params.id) ? await readFlyer(req.params.id, req.user!) : null;
  if (!job) res.status(404).json({ error: 'Flyer not found' });
  else res.json(job);
});

management.post('/admin/users/:id/role', requireAuth, requireRole('ADMIN'), async (req, res) => {
  const role = req.body?.role;
  if (typeof req.params.id !== "string" || !uuid.test(req.params.id) || (role !== 'STUDENT' && role !== 'HOST')) {
    res.status(400).json({ error: 'Expected user UUID and STUDENT or HOST role' });
    return;
  }
  const id = req.params.id;
  const { count } = await prisma.$transaction(async tx => {
    const result = await tx.user.updateMany({
      where: { id, role: { not: 'ADMIN' } }, data: { role },
    });
    if (result.count && role === 'STUDENT') {
      await tx.club.updateMany({ where: { hostId: id }, data: { hostId: null } });
    }
    return result;
  });
  if (!count) res.status(404).json({ error: 'No eligible user found' });
  else res.status(204).end();
});
