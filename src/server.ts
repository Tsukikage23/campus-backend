import 'dotenv/config';
import type { Server } from 'node:http';
import type { Worker } from 'bullmq';
import { app } from './app.js';
import { prisma } from './lib/prisma.js';
import { redis } from './lib/redis.js';
import { closeFlyerQueue, type FlyerJobData } from './queues/flyerQueue.js';
import { startBackend } from './startup.js';

let server: Server | undefined;
let flyerWorker: Worker<FlyerJobData> | undefined;

const logProcessError = (context: string, error: unknown) => {
  if (error instanceof Error) {
    console.error(`${context}: ${error.name}: ${error.message}`);
  } else {
    console.error(`${context}: non-Error value (${typeof error})`);
  }
};

let shutdownStarted = false;
let shutdownExitCode = 0;
const shutdown = async (reason: string, exitCode = 0) => {
  shutdownExitCode = Math.max(shutdownExitCode, exitCode);
  if (shutdownStarted) return;
  shutdownStarted = true;

  console.info(`${reason} received, shutting down`);
  try {
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server?.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }
    if (flyerWorker) await flyerWorker.close();
    await closeFlyerQueue();
    await prisma.$disconnect();
    await redis.quit();
  } catch (error) {
    logProcessError('Graceful shutdown failed', error);
    shutdownExitCode = 1;
  } finally {
    process.exit(shutdownExitCode);
  }
};

const start = async () => {
  try {
    const started = await startBackend();
    server = started.server;
    flyerWorker = started.flyerWorker;

    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('HTTP server started without a TCP address');
    }

    const host = address.address.includes(':') ? `[${address.address}]` : address.address;
    const environment = process.env.NODE_ENV ?? 'development';
    console.info(`Campus backend listening on ${host}:${address.port} (${environment})`);

    server.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        console.error(`Port ${address.port} is already in use.`);
      } else if (error.code === 'EACCES') {
        console.error(`Permission denied while binding to port ${address.port}.`);
      } else {
        console.error(`HTTP server failed: ${error.message}`);
      }
      process.exit(1);
    });

    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('uncaughtException', (error) => {
      logProcessError('Uncaught exception', error);
      void shutdown('Uncaught exception', 1);
    });
    process.on('unhandledRejection', (reason) => {
      logProcessError('Unhandled promise rejection', reason);
      void shutdown('Unhandled promise rejection', 1);
    });
  } catch (error) {
    logProcessError('Backend startup failed', error);
    process.exit(1);
  }
};

void start();
