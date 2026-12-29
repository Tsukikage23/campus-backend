import { Router, type ErrorRequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { optionalAuth, requireAuth, requireRole } from '../middleware/auth.middleware.js';

export const clubs = Router();
const admin = requireRole('ADMIN');
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const fields = { id: true, name: true, description: true, hostId: true, createdAt: true, updatedAt: true };
const fail = (statusCode: number, message: string): never => {
  throw Object.assign(new Error(message), { statusCode });
};

clubs.use((req,res,next)=>['GET','HEAD'].includes(req.method)?optionalAuth(req,res,next):requireAuth(req,res,next));
clubs.param('id', (_req, _res, next, id) => {
  if (!uuid.test(id)) fail(400, 'Invalid club ID');
  next();
});

function parseClub(input: unknown, isAdmin: boolean) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(400, 'Expected club fields');
  const body = input as Record<string, unknown>;
  const keys = Object.keys(body);
  if (!keys.length || keys.some(k => !['name', 'description', 'hostId'].includes(k))) {
    return fail(400, 'Expected name, description or hostId');
  }
  const data: { name?: string; description?: string | null; hostId?: string | null } = {};
  if ('name' in body) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 120 || /[\x00-\x1f]/.test(name)) return fail(400, 'Invalid club name');
    data.name = name;
  }
  if ('description' in body) {
    const value = body.description;
    if (value !== null && (typeof value !== 'string' || value.length > 2000 || value.includes('\0'))) {
      return fail(400, 'Invalid description');
    }
    data.description = value?.trim() || null;
  }
  if ('hostId' in body) {
    if (!isAdmin) return fail(403, 'Only admins can assign hosts');
    const id = body.hostId;
    if (id !== null && (typeof id !== 'string' || !uuid.test(id))) return fail(400, 'Invalid host ID');
    data.hostId = id;
  }
  return data;
}

// Serialize assignments with role changes so a demotion cannot leave a stale assignment.
async function checkHost(tx: Prisma.TransactionClient, id?: string | null) {
  if (!id) return;
  const hosts = await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id}::uuid AND role = 'HOST' FOR UPDATE` as unknown[];
  if (!hosts.length) fail(422, 'Choose an existing HOST');
}

clubs.get('/', async (req, res) => {
  const { q = '', limit = '20', offset = '0' } = req.query;
  if (typeof q !== 'string' || q.length > 120 || q.includes('\0') ||
      typeof limit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(limit) ||
      typeof offset !== 'string' || !/^\d{1,7}$/.test(offset)) {
    return fail(400, 'Invalid search or pagination');
  }
  const term = q.trim().replace(/[\\%_]/g, '\\$&');
  const rows = await prisma.club.findMany({
    where: { name: { contains: term, mode: 'insensitive' } },
    select: {...fields,hostId:!!req.user}, orderBy: { name: 'asc' }, take: Number(limit) + 1, skip: Number(offset),
  });
  res.json({ clubs: rows.slice(0, Number(limit)), hasMore: rows.length > Number(limit) });
});

clubs.get('/:id', async (req, res) => {
  const club = await prisma.club.findUniqueOrThrow({ where: { id: req.params.id }, select: {...fields,hostId:!!req.user} });
  res.json({ club });
});

clubs.post('/', admin, async (req, res) => {
  const data = parseClub(req.body, true);
  const name = data.name;
  if (!name) return fail(400, 'Club name required');
  const club = await prisma.$transaction(async tx => {
    await checkHost(tx, data.hostId);
    return tx.club.create({ data: { ...data, name }, select: fields });
  });
  res.location('/clubs/' + club.id).status(201).json({ club });
});

clubs.patch('/:id', requireRole('HOST', 'ADMIN'), async (req, res) => {
  const isAdmin = req.user!.role === 'ADMIN';
  const data = parseClub(req.body, isAdmin);
  const where = { id: String(req.params.id), ...(!isAdmin && { hostId: req.user!.id }) };
  const club = await prisma.$transaction(async tx => {
    await checkHost(tx, data.hostId);
    return tx.club.update({ where, data, select: fields });
  });
  res.json({ club });
});

clubs.delete('/:id', admin, async (req, res) => {
  await prisma.club.delete({ where: { id: String(req.params.id) } });
  res.status(204).end();
});

const clubErrors: ErrorRequestHandler = (err, _req, res, next) => {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'Club name already exists' });
    if (err.code === 'P2025') return res.status(404).json({ error: 'Club not found or unavailable' });
  }
  next(err);
};
clubs.use(clubErrors);
