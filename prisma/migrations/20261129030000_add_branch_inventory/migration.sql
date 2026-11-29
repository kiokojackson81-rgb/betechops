CREATE TYPE "BranchStockMovementType" AS ENUM ('RECEIVE', 'ADJUSTMENT', 'SALE', 'TRANSFER_IN', 'TRANSFER_OUT');

CREATE TABLE "BranchInventory" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 0,
  "minStockLevel" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BranchInventory_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BranchStockMovement" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "quantityDelta" INTEGER NOT NULL,
  "type" "BranchStockMovementType" NOT NULL,
  "reference" TEXT,
  "note" TEXT,
  "actorId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BranchStockMovement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BranchInventory_shopId_productId_key" ON "BranchInventory"("shopId", "productId");
CREATE INDEX "BranchInventory_shopId_quantity_idx" ON "BranchInventory"("shopId", "quantity");
CREATE INDEX "BranchStockMovement_shopId_productId_createdAt_idx" ON "BranchStockMovement"("shopId", "productId", "createdAt");
CREATE INDEX "BranchStockMovement_shopId_reference_idx" ON "BranchStockMovement"("shopId", "reference");

ALTER TABLE "BranchInventory" ADD CONSTRAINT "BranchInventory_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BranchInventory" ADD CONSTRAINT "BranchInventory_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BranchStockMovement" ADD CONSTRAINT "BranchStockMovement_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BranchStockMovement" ADD CONSTRAINT "BranchStockMovement_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
