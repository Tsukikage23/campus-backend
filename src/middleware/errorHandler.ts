import type { ErrorRequestHandler } from 'express';

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  const providedStatusCode = error instanceof Error && 'statusCode' in error
    ? error.statusCode
    : undefined;
  const statusCode = typeof providedStatusCode === 'number'
    && Number.isInteger(providedStatusCode)
    && providedStatusCode >= 400
    && providedStatusCode <= 599
    ? providedStatusCode
    : 500;
  const isProduction = process.env.NODE_ENV === 'production';
  const errorType = error instanceof Error ? error.name : typeof error;
  const errorMessage = error instanceof Error ? error.message : 'Request failed';
  const message = statusCode >= 500 && isProduction
    ? 'An unexpected error occurred'
    : errorMessage;

  console.error(`Request failed with status ${statusCode} (${errorType})`);

  response.status(statusCode).json({
    error: statusCode === 500 ? 'Internal Server Error' : message,
    message,
  });
};
