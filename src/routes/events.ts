import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';

export const events = Router();
events.use(requireAuth);
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const fail = (statusCode: number, message: string): never => {
  throw Object.assign(new Error(message), { statusCode });
};
const categories = ['Tech', 'Music', 'Sports', 'Workshops', 'Arts', 'Other'];

events.get('/hosts', requireRole('ADMIN'), async (_req, res) => {
  res.json(
    await prisma.user.findMany({
      where: { role: 'HOST' },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
  );
});

events.get('/milestones', async (req, res) => {
  res.json(
    await prisma.oDMilestone.findMany({
      where: { student: { email: req.user!.email } },
      select: {
        title: true,
        description: true,
        dueDate: true,
        completed: true,
      },
      orderBy: { dueDate: 'asc' },
    }),
  );
});

events.get('/events', async (req, res) => {
  const user = req.user!;
  const mine = {
    where: { student: { email: user.email } },
    select: { eventId: true },
  };
  const rows = await prisma.event.findMany({
    where: { startsAt: { gte: new Date() } },
    orderBy: { startsAt: 'asc' },
    include: {
      club: { select: { name: true, hostId: true } },
      registrations: mine,
      savedBy: mine,
      _count: { select: { registrations: true } },
    },
  });
  res.json(
    rows.map(({ club, registrations, savedBy, _count, ...event }) => ({
      ...event,
      clubName: club?.name,
      saved: !!savedBy.length,
      registered: !!registrations.length,
      attendees:
        user.role === 'ADMIN' ||
        (user.role === 'HOST' && club?.hostId === user.id)
          ? _count.registrations
          : undefined,
    })),
  );
});

events.post('/events', requireRole('HOST', 'ADMIN'), async (req, res) => {
  const {
    title,
    location,
    description,
    startsAt,
    category,
    clubId,
    odEligible,
  } = req.body ?? {};
  const valid = (s: unknown, max: number) =>
    typeof s === 'string' && s.trim() && s.length <= max && !s.includes('\0');
  if (
    !valid(title, 120) ||
    !valid(location, 200) ||
    typeof description !== 'string' ||
    description.length > 4000 ||
    description.includes('\0') ||
    !categories.includes(category) ||
    typeof clubId !== 'string' ||
    !uuid.test(clubId) ||
    typeof odEligible !== 'boolean' ||
    typeof startsAt !== 'string' ||
    !(Date.parse(startsAt) > Date.now())
  )
    return fail(400, 'Check event fields and select a future date');
  const user = req.user!;
  const event = await prisma.$transaction(async (tx) => {
    const [club] = await tx.$queryRaw<
      { hostId: string | null }[]
    >`SELECT "hostId" FROM "Club" WHERE id=${clubId}::uuid FOR UPDATE`;
    if (!club || (user.role !== 'ADMIN' && club.hostId !== user.id))
      return fail(403, 'Choose a club you manage');
    return tx.event.create({
      data: {
        title: title.trim(),
        location: location.trim(),
        description: description.trim(),
        category,
        clubId,
        odEligible,
        startsAt: new Date(startsAt),
        flyerUrls: [],
      },
    });
  });
  res.status(201).json(event);
});

events.post('/events/:id/:action', async (req, res) => {
  const { id: eventId, action } = req.params;
  const enabled = req.body?.enabled;
  if (
    !uuid.test(eventId) ||
    !['save', 'register'].includes(action) ||
    typeof enabled !== 'boolean'
  )
    return fail(400, 'Invalid event action');
  const { email, name } = req.user!;
  await prisma.$transaction(async (tx) => {
    if (
      !(await tx.event.findFirst({
        where: { id: eventId, startsAt: { gt: new Date() } },
      }))
    )
      return fail(404, 'Event unavailable');
    // The verified college email links sign-ins to pre-existing student records.
    const student = await tx.student.upsert({
      where: { email },
      update: { email },
      create: { email, name },
    });
    const key = { studentId: student.id, eventId };
    const args = { data: [key], skipDuplicates: true };
    if (action === 'save') {
      if (enabled) await tx.studentSavedEvent.createMany(args);
      else await tx.studentSavedEvent.deleteMany({ where: key });
    } else {
      if (enabled) await tx.eventRegistration.createMany(args);
      else await tx.eventRegistration.deleteMany({ where: key });
    }
  });
  res.sendStatus(204);
});
