import type { NextFunction, Request, Response } from 'express';
import { deleteSession, getUserFromSession, SESSION_COOKIE_NAME } from '../services/auth.service.js';
import type { Role } from '../types/auth.js';

const getCookie = (request: Request, name: string) => {
  const cookies = request.headers.cookie?.split(';') ?? [];
  const cookie = cookies.find((entry) => entry.trim().startsWith(`${name}=`));
  if (!cookie) return undefined;

  try {
    return decodeURIComponent(cookie.trim().slice(name.length + 1));
  } catch (error) {
    if (error instanceof URIError) return undefined;
    throw error;
  }
};

export const requireAuth = async (request: Request, _response: Response, next: NextFunction) => {
  try {
    const sessionId = getCookie(request, SESSION_COOKIE_NAME);
    if (!sessionId) {
      next(Object.assign(new Error('Authentication required'), { statusCode: 401 }));
      return;
    }

    const user = await getUserFromSession(sessionId);
    if (!user) {
      await deleteSession(sessionId);
      next(Object.assign(new Error('Authentication required'), { statusCode: 401 }));
      return;
    }

    request.user = user;
    next();
  } catch (error) {
    next(error);
  }
};

export const optionalAuth = async (req: Request, _res: Response, next: NextFunction) => {
  const id = getCookie(req, SESSION_COOKIE_NAME);
  if (id) req.user = (await getUserFromSession(id)) ?? undefined;
  next();
};

export const requireRole = (...roles: Role[]) => (request: Request, _response: Response, next: NextFunction) => {
  if (!request.user) {
    next(Object.assign(new Error('Authentication required'), { statusCode: 401 }));
    return;
  }

  if (!roles.includes(request.user.role)) {
    next(Object.assign(new Error('Insufficient permissions'), { statusCode: 403 }));
    return;
  }

  next();
};

export { getCookie };