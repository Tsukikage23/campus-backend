import { rateLimit } from 'express-rate-limit';

const windowMs = 15 * 60 * 1_000;

const createAuthRateLimiter = (limit: number) => rateLimit({
  windowMs,
  limit,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({
      error: 'Too Many Requests',
      message: 'Too many authentication requests. Please try again later.',
    });
  },
});

export const googleLoginRateLimiter = createAuthRateLimiter(60);
export const googleCallbackRateLimiter = createAuthRateLimiter(120);
export const sessionRateLimiter = createAuthRateLimiter(300);
