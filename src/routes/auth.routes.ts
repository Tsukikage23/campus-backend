import { transferGuest } from '../services/guest.js';
import { Router } from 'express';
import {
  authenticateGoogleCallback,
  createGoogleAuthorizationUrl,
  deleteSession,
  SESSION_COOKIE_NAME,
} from '../services/auth.service.js';
import {
  googleCallbackRateLimiter,
  googleLoginRateLimiter,
  sessionRateLimiter,
} from '../middleware/authRateLimit.js';
import { getCookie, requireAuth } from '../middleware/auth.middleware.js';

export const authRouter = Router();

authRouter.get('/google', googleLoginRateLimiter, async (_request, response) => {
  const authorizationUrl = await createGoogleAuthorizationUrl();
  response.redirect(authorizationUrl);
});

authRouter.get('/google/callback', googleCallbackRateLimiter, async (request, response) => {
  const { code, state } = request.query;
  if (typeof code !== 'string' || typeof state !== 'string') {
    response.status(400).json({ error: 'Missing Google OAuth callback parameters' });
    return;
  }

  const result = await authenticateGoogleCallback(code, state).catch((error: unknown) => {
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 403
        && request.accepts(['json', 'html']) === 'html') {
      response.redirect(303, '/?login=vit-required');
      return null;
    }
    throw error;
  });
  if (!result) return;
  await transferGuest(request,response,result.user);
  response.cookie(SESSION_COOKIE_NAME, result.sessionId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: result.maxAge,
    path: '/',
  });
  if (request.accepts(['json', 'html']) === 'html') {
    response.redirect(303, '/');
    return;
  }
  response.json({ user: result.user });
});

authRouter.get('/me', sessionRateLimiter, requireAuth, (request, response) => {
  response.json({ user: request.user });
});

authRouter.post('/logout', sessionRateLimiter, async (request, response) => {
  const sessionId = getCookie(request, SESSION_COOKIE_NAME);
  if (sessionId) await deleteSession(sessionId);

  response.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
  response.json({ message: 'Logged out successfully' });
});