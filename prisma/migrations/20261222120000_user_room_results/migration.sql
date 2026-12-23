-- Each user's final result in a finished room, kept after the room is closed (deleted).
-- Additive: one new table, linked only to User (rows go with the user, never with a room).

-- CreateTable
CREATE TABLE "UserRoomResult" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "roomCode" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "teamName" TEXT NOT NULL,
    "format" "TournamentFormat" NOT NULL,
    "place" INTEGER,
    "finish" TEXT NOT NULL,
    "teamCount" INTEGER NOT NULL,
    "played" INTEGER NOT NULL,
    "won" INTEGER NOT NULL,
    "drawn" INTEGER NOT NULL,
    "lost" INTEGER NOT NULL,
    "goalsFor" INTEGER NOT NULL,
    "goalsAgainst" INTEGER NOT NULL,
    "spent" DOUBLE PRECISION NOT NULL,
    "squadSize" INTEGER NOT NULL,
    "bestSigning" TEXT,
    "bestSigningPrice" DOUBLE PRECISION,
    "topScorer" TEXT,
    "topScorerGoals" INTEGER,
    "finishedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserRoomResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserRoomResult_userId_finishedAt_idx" ON "UserRoomResult"("userId", "finishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "UserRoomResult_userId_roomId_key" ON "UserRoomResult"("userId", "roomId");

-- AddForeignKey
ALTER TABLE "UserRoomResult" ADD CONSTRAINT "UserRoomResult_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

