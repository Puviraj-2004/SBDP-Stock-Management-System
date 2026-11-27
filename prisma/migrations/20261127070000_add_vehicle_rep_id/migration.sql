-- AlterTable
ALTER TABLE "Vehicle" ADD COLUMN "repId" TEXT;

-- CreateIndex
CREATE INDEX "Vehicle_repId_idx" ON "Vehicle"("repId");

-- AddForeignKey
ALTER TABLE "Vehicle" ADD CONSTRAINT "Vehicle_repId_fkey" FOREIGN KEY ("repId") REFERENCES "SalesRep"("id") ON DELETE SET NULL ON UPDATE CASCADE;
