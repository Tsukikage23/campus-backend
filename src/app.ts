import 'dotenv/config';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { timetable } from './routes/timetable.js';
import { events } from './routes/events.js';
import { clubs } from './routes/clubs.js';
import { management } from './routes/management.js';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { errorHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { prisma } from './lib/prisma.js';
import { redis } from './lib/redis.js';
import { authRouter } from './routes/auth.routes.js';

const configuredFrontendOrigins = process.env.FRONTEND_ORIGIN
  ?.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean) ?? [];

if (process.env.NODE_ENV === 'production' && configuredFrontendOrigins.length === 0) {
  throw new Error('FRONTEND_ORIGIN must be configured in production');
}

if (configuredFrontendOrigins.includes('*')) {
  throw new Error('FRONTEND_ORIGIN must contain explicit origins, not a wildcard');
}

const frontendOrigins = new Set(
  (configuredFrontendOrigins.length > 0 ? configuredFrontendOrigins : ['http://localhost:3000'])
    .map((origin) => {
      let url: URL;
      try {
        url = new URL(origin);
      } catch {
        throw new Error('FRONTEND_ORIGIN must contain valid HTTP or HTTPS origins');
      }

      if (
        (url.protocol !== 'http:' && url.protocol !== 'https:')
        || url.pathname !== '/'
        || url.search
        || url.hash
        || url.username
        || url.password
      ) {
        throw new Error('FRONTEND_ORIGIN must contain valid HTTP or HTTPS origins');
      }

      return url.origin;
    }),
);

export const app = express();

const trustedProxyAddresses = process.env.TRUSTED_PROXY_IPS
  ?.split(',')
  .map((address) => address.trim())
  .filter(Boolean) ?? [];

if (trustedProxyAddresses.includes('*')) {
  throw new Error('TRUSTED_PROXY_IPS must contain explicit proxy addresses, not a wildcard');
}

const isValidTrustedProxyAddress = (address: string) => {
  const [ip, prefix, ...extra] = address.split('/');
  const ipVersion = ip ? isIP(ip) : 0;
  if (ipVersion === 0 || extra.length > 0) return false;
  if (prefix === undefined) return true;

  const prefixLength = Number(prefix);
  const maxPrefixLength = ipVersion === 4 ? 32 : 128;
  return /^\d+$/.test(prefix) && prefixLength > 0 && prefixLength <= maxPrefixLength;
};

if (!trustedProxyAddresses.every(isValidTrustedProxyAddress)) {
  throw new Error('TRUSTED_PROXY_IPS must contain valid IP addresses or CIDR ranges with nonzero prefixes');
}

if (trustedProxyAddresses.length > 0) {
  app.set('trust proxy', trustedProxyAddresses);
}

app.use(requestLogger);
app.use(helmet());
app.use(cors({
  origin: (origin, callback) => {
    callback(null, origin !== undefined && frontendOrigins.has(origin));
  },
  credentials: true,
  methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type'],
  optionsSuccessStatus: 204,
}));
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const origin = req.get('origin');
  if (['POST', 'PATCH', 'DELETE'].includes(req.method) && origin !== undefined && !frontendOrigins.has(origin)) {
    res.status(403).json({ error: 'Untrusted origin' });
    return;
  }
  next();
});
app.use(express.json({ limit: '100kb' }));
app.use(express.static(resolve(__dirname, '../public'), { redirect: false }));
app.use('/api/timetable', timetable);
app.use('/api', events);
app.use(management);
app.use('/clubs', clubs);

app.get('/health', (_request, response) => {
  response.json({ status: 'ok' });
});

app.get('/health/ready', async (_request, response) => {
  const [postgresCheck, redisCheck] = await Promise.allSettled([
    prisma.$queryRaw`SELECT 1`,
    redis.ping(),
  ]);
  const postgresReady = postgresCheck.status === 'fulfilled';
  const redisReady = redisCheck.status === 'fulfilled' && redisCheck.value === 'PONG';
  const ready = postgresReady && redisReady;

  if (!postgresReady) console.warn('Readiness check failed: PostgreSQL unavailable');
  if (!redisReady) console.warn('Readiness check failed: Redis unavailable');

  response.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
  });
});

app.use('/auth', authRouter);

app.use((_request, response) => {
  response.status(404).json({
    error: 'Not Found',
    message: 'The requested resource was not found',
  });
});

app.use(errorHandler);
