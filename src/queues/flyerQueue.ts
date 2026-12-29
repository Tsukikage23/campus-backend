import { Queue, Worker, UnrecoverableError } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { redis, redisConnection } from '../lib/redis.js';
import { recognizeFlyer } from '../services/flyer.js';

export type FlyerJobData = { ownerId: string };
const name = 'flyer-processing';
const key = (id: string) => 'flyer:image:' + id;

export const createFlyerQueue = () => new Queue<FlyerJobData>(name, {
  connection: { ...redisConnection, maxRetriesPerRequest: 1 },
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1000 },
    removeOnComplete: { age: 3600, count: 100 },
    removeOnFail: { age: 3600, count: 100 },
  },
});
let queue: ReturnType<typeof createFlyerQueue> | undefined;
const producer = () => queue ??= createFlyerQueue();
export const closeFlyerQueue = () => queue?.close();

export async function submitFlyer(ownerId: string, image: Buffer) {
  const id = randomUUID();
  await redis.set(key(id), image, 'EX', 1800);
  try {
    await producer().add('extract', { ownerId }, { jobId: id });
    return id;
  } catch (error) {
    await redis.del(key(id));
    throw error;
  }
}

export async function readFlyer(id: string, user: { id: string; role: string }) {
  const job = await producer().getJob(id);
  if (!job || (job.data.ownerId !== user.id && user.role !== 'ADMIN')) return null;
  const status = await job.getState();
  // Fetch again after completion in case state changed during the first read.
  const result = status === 'completed' ? (await producer().getJob(id))?.returnvalue : undefined;
  return { status, result };
}

export const createFlyerWorker = () => {
  const worker = new Worker<FlyerJobData>(name, async job => {
    const image = await redis.getBuffer(key(job.id!));
    if (!image) throw new UnrecoverableError('Flyer expired');
    return recognizeFlyer(image);
  }, { connection: redisConnection });
  worker.on('completed', job => {
    void redis.del(key(job.id!)).catch(() => console.warn('Flyer cleanup deferred to TTL'));
  });
  worker.on('error', () => console.error('Flyer worker error'));
  worker.on('failed', job => console.warn('Flyer job failed', job?.id));
  return worker;
};
