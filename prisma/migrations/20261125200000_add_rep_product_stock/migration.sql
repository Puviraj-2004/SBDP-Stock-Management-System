-- CreateTable
CREATE TABLE "RepProductStock" (
    "id" TEXT NOT NULL,
    "repId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "allocatedQuantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RepProductStock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RepProductStock_repId_idx" ON "RepProductStock"("repId");

-- CreateIndex
CREATE INDEX "RepProductStock_productId_idx" ON "RepProductStock"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "RepProductStock_repId_productId_key" ON "RepProductStock"("repId", "productId");

-- AddForeignKey
ALTER TABLE "RepProductStock" ADD CONSTRAINT "RepProductStock_repId_fkey" FOREIGN KEY ("repId") REFERENCES "SalesRep"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepProductStock" ADD CONSTRAINT "RepProductStock_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
