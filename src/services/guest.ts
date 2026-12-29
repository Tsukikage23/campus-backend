import { randomBytes, createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { getCookie } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import type { AuthenticatedUser } from '../types/auth.js';

const cookie = 'campus_guest';
export function guestKey(req: Request, res?: Response) {
  let token = getCookie(req, cookie);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    if (!res) return null;
    token = randomBytes(32).toString('hex');
    res.cookie(cookie, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 180 * 86400000,
      path: '/',
    });
  }
  return createHash('sha256').update(token).digest('hex');
}

export async function transferGuest(
  req: Request,
  res: Response,
  user: AuthenticatedUser,
) {
  const guestId = guestKey(req);
  if (!guestId) return;
  await prisma.$transaction(async (tx) => {
    const entries = await tx.guestEntry.findMany({ where: { guestId } });
    if (!entries.length) return;
    const { email, name } = user;
    const { id: studentId } = await tx.student.upsert({
      where: { email },
      update: { email },
      create: { email, name },
    });
    for (const { eventId, registered, saved } of entries) {
      const data = [{ studentId, eventId }];
      if (registered)
        await tx.eventRegistration.createMany({ data, skipDuplicates: true });
      if (saved)
        await tx.studentSavedEvent.createMany({ data, skipDuplicates: true });
    }
    await tx.guestEntry.deleteMany({ where: { guestId } });
  });
  res.clearCookie(cookie, { path: '/' });
}
