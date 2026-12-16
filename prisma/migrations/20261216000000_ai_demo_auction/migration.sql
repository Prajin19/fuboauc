-- CreateEnum
CREATE TYPE "AiPersonality" AS ENUM ('AGGRESSIVE', 'BUDGET_CONSCIOUS', 'STAR_FOCUSED', 'BALANCED_SQUAD');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isBot" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Room" ADD COLUMN     "isDemo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "aiPersonality" "AiPersonality";
