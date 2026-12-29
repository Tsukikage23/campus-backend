import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { it, expect } from 'vitest';
import sharp from 'sharp';

it.skipIf(!process.env.TEST_REDIS_PORT)('processes a flyer and isolates host results', async () => {
  const port = process.env.TEST_REDIS_PORT!;
  const server = spawn('redis-server', ['--bind', '127.0.0.1', '--port', port, '--save', '', '--appendonly', 'no']);
  try {
    await new Promise<void>((resolve, reject) => {
      server.on('error', reject);
      server.on('exit', () => reject(new Error('Test Redis stopped')));
      server.stdout.on('data', chunk => {
        if (chunk.toString().includes('Ready to accept connections')) resolve();
      });
    });
    process.env.REDIS_HOST = '127.0.0.1';
    process.env.REDIS_PORT = port;
    const { redis } = await import('../src/lib/redis.js');
    const queue = await import('../src/queues/flyerQueue.js');
    const worker = queue.createFlyerWorker();
    try {
      await worker.waitUntilReady();
      const image = await sharp(Buffer.from('<svg width="800" height="200" xmlns="http://www.w3.org/2000/svg"><rect width="800" height="200" fill="white"/><text x="40" y="120" font-size="72">Campus Day</text></svg>')).jpeg().toBuffer();
      const host = { id: 'one', role: 'HOST' };
      const id = await queue.submitFlyer(host.id, image);
      expect(await queue.readFlyer(id, { ...host, id: 'two' })).toBeNull();
      for (let i = 0; i < 100; i++) {
        if ((await queue.readFlyer(id, host))?.status === 'completed') break;
        await delay(100);
      }
      const job = await queue.readFlyer(id, host);
      expect(job?.result.event.title).toMatch(/Campus Day/i);
      expect(await queue.readFlyer(id, { id: 'two', role: 'ADMIN' })).toEqual(job);
    } finally {
      await worker.close();
      await queue.closeFlyerQueue();
      await redis.quit();
    }
  } finally {
    if (server.pid && server.exitCode === null) {
      const done = once(server, 'exit');
      server.kill();
      await done;
    }
  }
}, 30000);
