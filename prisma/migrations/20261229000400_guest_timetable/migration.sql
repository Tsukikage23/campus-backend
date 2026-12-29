-- CreateTable
CREATE TABLE "Timetable" (
    "userId" UUID NOT NULL,
    "image" BYTEA NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Timetable_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "GuestEntry" (
    "guestId" TEXT NOT NULL,
    "eventId" UUID NOT NULL,
    "registered" BOOLEAN NOT NULL DEFAULT false,
    "saved" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "GuestEntry_pkey" PRIMARY KEY ("guestId","eventId")
);

-- CreateIndex
CREATE INDEX "GuestEntry_eventId_idx" ON "GuestEntry"("eventId");

-- AddForeignKey
ALTER TABLE "Timetable" ADD CONSTRAINT "Timetable_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestEntry" ADD CONSTRAINT "GuestEntry_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
