-- The flag-icons country code of each player (prisma/data/nationality.csv, merged by the seed),
-- for the flag behind the auction lot card. Additive and nullable: no existing data changes.

-- AlterTable
ALTER TABLE "Player" ADD COLUMN "nationalityCode" TEXT;
