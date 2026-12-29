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

## Club management

Apply the club migration with `npm run prisma:deploy` and regenerate the Prisma
client with `npm run prisma:generate`. Existing clubs start without a host.

| Request | Access | Behavior |
| --- | --- | --- |
| GET /clubs?q=robot&limit=20&offset=0 | Public | Search names case-insensitively, sorted by name. Returns clubs and hasMore. Limit 1–100. |
| GET /clubs/:id | Public | Return one club by UUID. |
| POST /clubs | Admin | Create a club. Returns 201 and a Location header. |
| PATCH /clubs/:id | Admin or assigned host | Edit the supplied fields only. Only admins can change hostId. |
| DELETE /clubs/:id | Admin | Remove a club and detach its events. Returns 204. |

Send JSON such as `{"name":"Robotics","description":"Weekly builds"}`.
Names are trimmed, case-sensitive unique and limited to 120 characters.
Descriptions may be null or up to 2,000 characters. Assign an existing HOST
using their user UUID in hostId. Send null to unassign. A host may manage
multiple clubs. Demotion to STUDENT clears all assignments in the same
transaction. A host editing a club outside their assignment receives 404.
Duplicate names return 409 and ineligible host assignments return 422.

For integration tests set CLUB_TEST_DATABASE_URL to a dedicated migrated
PostgreSQL test database and run npm test. The club tests substitute the
session lookup and exercise HTTP routes against real database records.

## Campus web app

Express serves the frontend from public/ at the same origin as the API.
Keep public/ alongside dist/ when deploying. No separate frontend server is
needed. Start PostgreSQL and Redis, configure .env, run npm ci, npm run
prisma:generate, npm run prisma:deploy and npm run build, then npm start.
For local use open http://localhost:3000 and set FRONTEND_ORIGIN to that
origin. Register http://localhost:3000/auth/google/callback with Google and
set GOOGLE_CALLBACK_URL accordingly. Use HTTPS in production.

The appearance button follows the system preference until overridden locally.
Authenticated users can search upcoming events, save them and register.
The Dashboard lets admins and assigned hosts publish events and see counts.
Optional flyer OCR suggests text only. Verify dates and times manually.
The API stores times in UTC and the browser displays them in local time.

GET /api/events returns upcoming events with personal bookmark and registration
flags. POST /api/events publishes to a managed club. POST /api/events/:id/save
and /register (under the same event path) take {"enabled":true} or false.
GET /api/hosts lists assignable hosts for admins. GET /api/milestones returns
the signed-in user's existing OD milestones. Registration does not grant OD.
The first save or registration links the verified college email to Student,
creating a record with a null registration number if necessary.

### Managing published events

Use Dashboard → Edit to change a future event or cancel it after confirmation.
PATCH /api/events/:id accepts title, description, location, category, startsAt
and odEligible. The club cannot be changed. DELETE /api/events/:id marks the
event cancelled. Only the assigned host or an administrator can perform these
actions. Cancelled events remain visible until the scheduled start for users
who bookmarked or registered for them. Those users can remove their entries.
Cancellation sends no email and does not delete historical records.

### Student sign-in

New accounts and students require a verified Google email at exactly
@vitstudent.ac.in and a matching Google Workspace hosted domain. Older student
sessions require one fresh sign-in. Existing HOST and ADMIN accounts retain
the verified COLLEGE_EMAIL_DOMAIN option. There is no club self-registration.

### Guest access and timetable

Explore, club browsing, saving and registration work without sign-in. Guest
entries are linked to an HTTP-only browser cookie for 180 days. Clearing the
cookie loses access. Guest counts represent browsers, not verified people.
On sign-in the browser's entries transfer to the account. Use a separate
browser profile on shared devices. OD records and management stay protected.

Timetable → Upload timetable starts Google sign-in. Students can upload,
view, replace or delete their own PNG or JPEG screenshot at /api/timetable
(POST raw image bytes, GET or DELETE). Maximum 5 MiB and 12 megapixels.

### Automatic timetable parsing and free time

Uploads run through offline English OCR. Use a clear, horizontal screenshot
with English weekdays and explicit start/end times. The parser also tries
grids with time headers above weekday rows and separate theory/lab rows.
Slot codes alone do not identify an enrolled class. OCR can miss cells and
misread hours. Review all seven days against the image before saving.

The private schedule endpoint GET /api/timetable/schedule returns the draft,
version and any confirmed gaps. PATCH the same URL with version, lessons
(day, start, end, label) and window (start, end, minimum in minutes) to
confirm. Times use campus-local HH:MM. POST /api/timetable/parse scans an
older upload once. Replacing the image resets the schedule and deleting it
removes both. The calculation merges overlapping classes and treats days
without classes as free. It excludes no holidays, events or travel time.

For Vellore VTOP use the complete dark-mode weekly grid with blue borders,
red enrolled cells, both time headers and all seven days. The Vellore
template uses fixed period times, including the separate lab boundaries.
Check these against your semester before confirming. The registration list
alone is not a timetable. Crop out the portal profile header before upload.

### Manual timetable entry

Choose Timetable → Enter slots manually and sign in as a student. Select
theory or lab codes, or type a combination such as A2+TA2 or L1+L2.
Add one course at a time, review the generated weekly periods, then choose
Save and find free slots. The Vellore grid supplies the times and repeated
meetings. Custom times can be added or edited individually. No image is
required. GET /api/timetable/slots returns the slot catalog. PATCH
/api/timetable/schedule with version null creates a new manual schedule.
