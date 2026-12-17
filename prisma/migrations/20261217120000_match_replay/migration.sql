-- The public replay of each simulated match (timeline, commentary, match stats, player match
-- ratings), one row per match. Additive: no existing data changes.

-- CreateTable
CREATE TABLE "MatchReplay" (
    "matchId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MatchReplay_pkey" PRIMARY KEY ("matchId")
);

-- AddForeignKey
ALTER TABLE "MatchReplay" ADD CONSTRAINT "MatchReplay_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

