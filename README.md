# Campus Event Management API

Initial backend infrastructure for the Campus Event Management and OD Platform.

## Stack

- Node.js, Express, TypeScript
- PostgreSQL with Prisma ORM
- Redis with BullMQ

## Structure

```text
prisma/schema.prisma       Database models and relations
src/app.ts                 Express application and middleware
src/server.ts              HTTP server and graceful shutdown
src/lib/prisma.ts          Singleton Prisma client
src/lib/redis.ts           Redis connection configuration and client
src/queues/flyerQueue.ts   Flyer processing queue and worker
src/middleware/            Shared Express middleware
```

## Setup

1. Copy `.env.example` to `.env` and update the PostgreSQL and Redis values.
2. Install dependencies with `npm install`.
3. Generate Prisma Client with `npm run prisma:generate`.
4. Apply the existing migration with `npm run prisma:deploy`.
5. Start development with `npm run dev`.

The health endpoint is available at `GET /health`.

## Roles and flyer extraction

Use Node 24, PostgreSQL and Redis. Run npm ci, npm run prisma:generate
and npm run prisma:deploy to apply the checked-in migration on a fresh database.
Set FRONTEND_ORIGIN to a comma-separated list of trusted browser origins.
POST requests with an Origin header outside that list are rejected.

Google sign-in creates STUDENT accounts. Provision the first ADMIN in the
database after verifying the account. An ADMIN can POST JSON
`{"role":"HOST"}` or `{"role":"STUDENT"}` to /admin/users/:id/role
using a user UUID. Existing administrators cannot be changed via this API.
Sessions read the current role from PostgreSQL on each request.

HOST and ADMIN users can POST raw image/png or image/jpeg bytes to /flyers
with their session cookie. Limit 4 MiB, 8 megapixels and 5 uploads per minute
per account per API instance. Poll the Location URL (/flyers/:id) returned
with HTTP 202. Only the submitting host and administrators may read a job.
A completed result contains text, confidence, and suggested event title,
date, time and location. English OCR runs offline. Review suggestions before
use. Empty or unrecognized fields may be null. No event is created or modified.

Redis holds normalized images for up to 30 minutes with early removal on
success. BullMQ trims completed and failed jobs lazily at one hour or 100
jobs per state. Size Redis for the expected backlog and restrict access to it.
The worker processes one job at a time. Stop legacy producers and drain old
URL-based jobs before deploying the new upload format.

Run npm test for HTTP and OCR tests. With redis-server on PATH use
`TEST_REDIS_PORT=49738 npm test` on a free local port for the queue test.
The suite uses mocks for Google and Prisma.
