-- Room setup option: each player's first lot opens at his catalog (system) price, or every
-- player opens at the same flat $0.50M. Additive: existing rooms keep catalog prices.

-- CreateEnum
CREATE TYPE "StartingPriceMode" AS ENUM ('CATALOG', 'FLAT');

-- AlterTable
ALTER TABLE "RoomSettings" ADD COLUMN "startingPriceMode" "StartingPriceMode" NOT NULL DEFAULT 'CATALOG';
