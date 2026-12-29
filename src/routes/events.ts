import { Router, type RequestHandler } from 'express';
import { prisma } from '../lib/prisma.js';
import { rateLimit } from 'express-rate-limit';
import { guestKey } from '../services/guest.js';
import {
  optionalAuth,
  requireAuth,
  requireRole,
} from '../middleware/auth.middleware.js';

export const events = Router();
const guestLimit = rateLimit({
  windowMs: 60000,
  limit: 40,
  skip: (req) => !!req.user,
});
events.use((req, res, next) => {
  const open =
    (req.path === '/events' && req.method === 'GET') ||
    (req.method === 'POST' &&
      /^\/events\/[^/]+\/(save|register)$/.test(req.path));
  return open ? optionalAuth(req, res, next) : requireAuth(req, res, next);
});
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
  if (!req.user) {
    const guestId = guestKey(req, res)!;
    const rows = await prisma.event.findMany({
      where: {
        startsAt: { gt: new Date() },
        OR: [{ cancelledAt: null }, { guestEntries: { some: { guestId } } }],
      },
      orderBy: { startsAt: 'asc' },
      select: {
        id: true,
        title: true,
        description: true,
        location: true,
        startsAt: true,
        endsAt: true,
        category: true,
        odEligible: true,
        cancelledAt: true,
        club: { select: { name: true } },
        guestEntries: {
          where: { guestId },
          select: { registered: true, saved: true },
        },
      },
    });
    res.json(
      rows.map(({ club, guestEntries, ...e }) => ({
        ...e,
        clubName: club?.name,
        saved: false,
        registered: false,
        ...guestEntries[0],
      })),
    );
    return;
  }
  const user = req.user!;
  const mine = {
    where: { student: { email: user.email } },
    select: { eventId: true },
  };
  const rows = await prisma.event.findMany({
    where: {
      startsAt: { gte: new Date() },
      OR: [
        { cancelledAt: null },
        { registrations: { some: mine.where } },
        { savedBy: { some: mine.where } },
      ],
    },
    orderBy: { startsAt: 'asc' },
    include: {
      club: { select: { name: true, hostId: true } },
      registrations: mine,
      savedBy: mine,
      _count: {
        select: {
          registrations: true,
          guestEntries: { where: { registered: true } },
        },
      },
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
          ? _count.registrations + _count.guestEntries
          : undefined,
    })),
  );
});

function eventFields(input: Record<string, unknown>) {
  const { title, location, description, startsAt, category, odEligible } =
    input;
  const valid = (s: unknown, max: number): s is string =>
    typeof s === 'string' && !!s.trim() && s.length <= max && !s.includes('\0');
  if (
    !valid(title, 120) ||
    !valid(location, 200) ||
    typeof description !== 'string' ||
    description.length > 4000 ||
    description.includes('\0') ||
    typeof category !== 'string' ||
    !categories.includes(category) ||
    typeof odEligible !== 'boolean' ||
    typeof startsAt !== 'string' ||
    !(Date.parse(startsAt) > Date.now())
  )
    return fail(400, 'Check event fields and select a future date');
  return {
    title: title.trim(),
    location: location.trim(),
    description: description.trim(),
    category,
    odEligible,
    startsAt: new Date(startsAt),
  };
}

events.post('/events', requireRole('HOST', 'ADMIN'), async (req, res) => {
  const { clubId } = req.body ?? {};
  if (typeof clubId !== 'string' || !uuid.test(clubId))
    return fail(400, 'Invalid club ID');
  const fields = eventFields(req.body);
  const user = req.user!;
  const event = await prisma.$transaction(async (tx) => {
    const [club] = await tx.$queryRaw<
      { hostId: string | null }[]
    >`SELECT "hostId" FROM "Club" WHERE id=${clubId}::uuid FOR UPDATE`;
    if (!club || (user.role !== 'ADMIN' && club.hostId !== user.id))
      return fail(403, 'Choose a club you manage');
    return tx.event.create({
      data: {
        ...fields,
        clubId,
        flyerUrls: [],
      },
    });
  });
  res.status(201).json(event);
});

const manageEvent: RequestHandler = async (req, res) => {
  const id = req.params.id;
  if (typeof id !== 'string' || !uuid.test(id))
    return fail(400, 'Invalid event ID');
  const user = req.user!;
  const cancel = req.method === 'DELETE';
  const updated = await prisma.$transaction(async (tx) => {
    const where = {
      id,
      cancelledAt: null,
      startsAt: { gt: new Date() },
      ...(user.role === 'ADMIN' ? {} : { club: { hostId: user.id } }),
    };
    const current = await tx.event.findFirst({ where });
    if (!current) return fail(404, 'Event unavailable');
    const data = () => {
      if (cancel) return { cancelledAt: new Date() };
      const body = req.body;
      const keys = Object.keys(body ?? {});
      if (
        !keys.length ||
        keys.some(
          (key) =>
            ![
              'title',
              'description',
              'category',
              'location',
              'odEligible',
              'startsAt',
            ].includes(key),
        )
      )
        return fail(400, 'Invalid event fields');
      const fields = eventFields({
        ...current,
        description: current.description ?? '',
        startsAt: current.startsAt.toISOString(),
        ...body,
      });
      if (current.endsAt && fields.startsAt >= current.endsAt)
        return fail(400, 'Start must precede the event end');
      return fields;
    };
    const result = await tx.event.updateMany({
      where: { ...where, updatedAt: current.updatedAt },
      data: data(),
    });
    if (!result.count)
      return fail(409, 'Event changed. Refresh and try again.');
    return tx.event.findUniqueOrThrow({ where: { id } });
  });
  if (cancel) res.status(204).end();
  else res.json(updated);
};
events.patch('/events/:id', requireRole('HOST', 'ADMIN'), manageEvent);
events.delete('/events/:id', requireRole('HOST', 'ADMIN'), manageEvent);

events.post('/events/:id/:action', guestLimit, async (req, res) => {
  const { id: eventId, action } = req.params;
  const enabled = req.body?.enabled;
  if (
    typeof eventId !== "string" || typeof action !== "string" ||
    !uuid.test(eventId) ||
    !['save', 'register'].includes(action) ||
    typeof enabled !== 'boolean'
  )
    return fail(400, 'Invalid event action');
  const user = req.user;
  await prisma.$transaction(async (tx) => {
    // Hold a shared row lock until the action commits so cancellation cannot race a new registration.
    const [event] = await tx.$queryRaw<
      { cancelledAt: Date | null; startsAt: Date }[]
    >`SELECT "cancelledAt","startsAt" FROM "Event" WHERE id=${eventId}::uuid FOR SHARE`;
    if (
      !event ||
      event.startsAt <= new Date() ||
      (enabled && event.cancelledAt)
    )
      return fail(404, 'Event unavailable');
    if (!user) {
      const guestId = guestKey(req, res)!;
      const change =
        action === 'register' ? { registered: enabled } : { saved: enabled };
      const key = { guestId, eventId };
      await tx.guestEntry.upsert({
        where: { guestId_eventId: key },
        create: { ...key, ...change },
        update: change,
      });
      if (!enabled)
        await tx.guestEntry.deleteMany({
          where: { ...key, registered: false, saved: false },
        });
      return;
    }
    const { email, name } = user;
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
