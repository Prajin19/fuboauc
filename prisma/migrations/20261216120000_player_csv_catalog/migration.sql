-- The player catalog becomes prisma/data/players.csv (`npm run db:seed` loads it): 13 positions,
-- each with its own rating, the CSV stats, set-piece columns, and overall = best position rating.
-- Every old player goes first, with what belongs to him (auction lots and pool entries, squad
-- places, purchases, lineup places, trade offers and transfers cascade; match events and MVPs
-- keep their rows without a player).
DELETE FROM "Player";

-- Formations: 4-3-3 (default), 4-4-2, 3-5-2 and 4-2-3-1. Lineups in any other formation go back to 4-3-3.
UPDATE "FinalLineup" SET "formation" = 'F_433' WHERE "formation"::text NOT IN ('F_433', 'F_442', 'F_352', 'F_4231');

-- AlterEnum
BEGIN;
CREATE TYPE "PlayerPosition_new" AS ENUM ('GK', 'CB', 'LB', 'RB', 'DMF', 'CMF', 'AMF', 'LMF', 'RMF', 'LWF', 'RWF', 'SS', 'CF');
ALTER TABLE "Player" ALTER COLUMN "primaryPosition" TYPE "PlayerPosition_new" USING ("primaryPosition"::text::"PlayerPosition_new");
ALTER TABLE "Player" ALTER COLUMN "secondaryPosition" TYPE "PlayerPosition_new" USING ("secondaryPosition"::text::"PlayerPosition_new");
ALTER TABLE "FinalLineupPlayer" ALTER COLUMN "assignedPosition" TYPE "PlayerPosition_new" USING ("assignedPosition"::text::"PlayerPosition_new");
ALTER TYPE "PlayerPosition" RENAME TO "PlayerPosition_old";
ALTER TYPE "PlayerPosition_new" RENAME TO "PlayerPosition";
DROP TYPE "PlayerPosition_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "Formation_new" AS ENUM ('F_433', 'F_442', 'F_352', 'F_4231');
ALTER TABLE "FinalLineup" ALTER COLUMN "formation" DROP DEFAULT;
ALTER TABLE "FinalLineup" ALTER COLUMN "formation" TYPE "Formation_new" USING ("formation"::text::"Formation_new");
ALTER TYPE "Formation" RENAME TO "Formation_old";
ALTER TYPE "Formation_new" RENAME TO "Formation";
DROP TYPE "Formation_old";
ALTER TABLE "FinalLineup" ALTER COLUMN "formation" SET DEFAULT 'F_433';
COMMIT;

-- AlterTable
ALTER TABLE "Player" DROP COLUMN "defending",
DROP COLUMN "goalkeeperRating",
DROP COLUMN "pace",
DROP COLUMN "passing",
DROP COLUMN "physical",
DROP COLUMN "shooting",
ADD COLUMN     "acceleration" INTEGER NOT NULL,
ADD COLUMN     "aggression" INTEGER NOT NULL,
ADD COLUMN     "balance" INTEGER NOT NULL,
ADD COLUMN     "ballControl" INTEGER NOT NULL,
ADD COLUMN     "captaincy" INTEGER NOT NULL,
ADD COLUMN     "curl" INTEGER NOT NULL,
ADD COLUMN     "defensiveAwareness" INTEGER NOT NULL,
ADD COLUMN     "defensiveEngagement" INTEGER NOT NULL,
ADD COLUMN     "finishing" INTEGER NOT NULL,
ADD COLUMN     "fkTaker2" INTEGER NOT NULL,
ADD COLUMN     "gkAwareness" INTEGER NOT NULL,
ADD COLUMN     "gkCatching" INTEGER NOT NULL,
ADD COLUMN     "gkParrying" INTEGER NOT NULL,
ADD COLUMN     "gkReach" INTEGER NOT NULL,
ADD COLUMN     "gkReflexes" INTEGER NOT NULL,
ADD COLUMN     "heading" INTEGER NOT NULL,
ADD COLUMN     "joinsAttack" INTEGER NOT NULL,
ADD COLUMN     "jumping" INTEGER NOT NULL,
ADD COLUMN     "kickingPower" INTEGER NOT NULL,
ADD COLUMN     "leftCkTaker" INTEGER NOT NULL,
ADD COLUMN     "loftedPass" INTEGER NOT NULL,
ADD COLUMN     "longFkTaker" INTEGER NOT NULL,
ADD COLUMN     "lowPass" INTEGER NOT NULL,
ADD COLUMN     "offensiveAwareness" INTEGER NOT NULL,
ADD COLUMN     "physicalContact" INTEGER NOT NULL,
ADD COLUMN     "pkTaker" INTEGER NOT NULL,
ADD COLUMN     "placeKicking" INTEGER NOT NULL,
ADD COLUMN     "ratingAMF" INTEGER NOT NULL,
ADD COLUMN     "ratingCB" INTEGER NOT NULL,
ADD COLUMN     "ratingCF" INTEGER NOT NULL,
ADD COLUMN     "ratingCMF" INTEGER NOT NULL,
ADD COLUMN     "ratingDMF" INTEGER NOT NULL,
ADD COLUMN     "ratingGK" INTEGER NOT NULL,
ADD COLUMN     "ratingLB" INTEGER NOT NULL,
ADD COLUMN     "ratingLMF" INTEGER NOT NULL,
ADD COLUMN     "ratingLWF" INTEGER NOT NULL,
ADD COLUMN     "ratingRB" INTEGER NOT NULL,
ADD COLUMN     "ratingRMF" INTEGER NOT NULL,
ADD COLUMN     "ratingRWF" INTEGER NOT NULL,
ADD COLUMN     "ratingSS" INTEGER NOT NULL,
ADD COLUMN     "rightCkTaker" INTEGER NOT NULL,
ADD COLUMN     "shortFkTaker" INTEGER NOT NULL,
ADD COLUMN     "speed" INTEGER NOT NULL,
ADD COLUMN     "stamina" INTEGER NOT NULL,
ADD COLUMN     "tackling" INTEGER NOT NULL,
ADD COLUMN     "tightPossession" INTEGER NOT NULL,
ALTER COLUMN "nationality" DROP NOT NULL,
ALTER COLUMN "age" DROP NOT NULL,
ALTER COLUMN "overallRating" DROP DEFAULT,
ALTER COLUMN "dribbling" DROP DEFAULT;

-- CreateIndex
CREATE UNIQUE INDEX "Player_name_key" ON "Player"("name");

