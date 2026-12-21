import type { RequestHandler } from 'express';

export const requestLogger: RequestHandler = (request, response, next) => {
  const startedAt = process.hrtime.bigint();

  response.once('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    console.info(
      `${request.method} ${request.path} ${response.statusCode} ${durationMs.toFixed(2)}ms`,
    );
  });

  next();
};
