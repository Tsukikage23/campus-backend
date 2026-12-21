import type { Server } from 'node:http';
import type { Worker } from 'bullmq';
import { app } from './app.js';
import { prisma } from './lib/prisma.js';
import { redis } from './lib/redis.js';
import { createFlyerWorker, type FlyerJobData } from './queues/flyerQueue.js';

const getPort = () => {
  const portValue = process.env.PORT ?? '3000';
  const port = Number(portValue);

  if (!/^\d+$/.test(portValue) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  return port;
};

const waitUntilListening = (server: Server) => new Promise<void>((resolve, reject) => {
  const onListening = () => {
    server.off('error', onError);
    resolve();
  };
  const onError = (error: Error) => {
    server.off('listening', onListening);
    reject(error);
  };

  server.once('listening', onListening);
  server.once('error', onError);
});

const closeServer = (server: Server) => new Promise<void>((resolve, reject) => {
  server.close((error) => {
    if (error) reject(error);
    else resolve();
  });
});

const cleanupFailedStartup = async (
  server: Server | undefined,
  worker: Worker<FlyerJobData> | undefined,
) => {
  if (server?.listening) {
    try {
      await closeServer(server);
    } catch {
      console.error('Failed to close the HTTP server after startup failure');
    }
  }

  if (worker) {
    try {
      await worker.close();
    } catch {
      console.error('Failed to close the flyer worker after startup failure');
    }
  }

  try {
    await prisma.$disconnect();
  } catch {
    console.error('Failed to disconnect Prisma after startup failure');
  }

  try {
    redis.disconnect();
  } catch {
    console.error('Failed to disconnect Redis after startup failure');
  }
};

const getErrorCode = (error: unknown) =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

export const startBackend = async (portOverride?: number) => {
  let server: Server | undefined;
  let worker: Worker<FlyerJobData> | undefined;
  let phase = 'configuration';

  try {
    const port = portOverride ?? getPort();
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error('Invalid port');
    }

    phase = 'PostgreSQL';
    await prisma.$connect();

    phase = 'Redis';
    const redisResponse = await redis.ping();
    if (redisResponse !== 'PONG') throw new Error('Redis ping failed');

    phase = 'flyer worker';
    worker = createFlyerWorker();
    await worker.waitUntilReady();

    phase = 'HTTP server';
    server = app.listen(port);
    server.requestTimeout = 300_000;
    server.headersTimeout = 60_000;
    server.keepAliveTimeout = 5_000;
    await waitUntilListening(server);

    return { server, flyerWorker: worker };
  } catch (error) {
    await cleanupFailedStartup(server, worker);
    const code = getErrorCode(error);
    throw new Error(`${phase} startup failed${code ? ` (${code})` : ''}`);
  }
};
