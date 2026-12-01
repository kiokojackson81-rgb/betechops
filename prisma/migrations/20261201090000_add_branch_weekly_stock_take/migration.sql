CREATE TYPE "BranchStockTakeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "BranchStockTake" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "submittedById" TEXT NOT NULL,
  "status" "BranchStockTakeStatus" NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewNote" TEXT,
  CONSTRAINT "BranchStockTake_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BranchStockTakeItem" (
  "id" TEXT NOT NULL,
  "stockTakeId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "expectedQuantity" INTEGER NOT NULL,
  "actualQuantity" INTEGER NOT NULL,
  "varianceReason" TEXT,
  "note" TEXT,
  CONSTRAINT "BranchStockTakeItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BranchStockTake_shopId_status_idx" ON "BranchStockTake"("shopId", "status");
CREATE INDEX "BranchStockTakeItem_stockTakeId_idx" ON "BranchStockTakeItem"("stockTakeId");
CREATE INDEX "BranchStockTakeItem_productId_idx" ON "BranchStockTakeItem"("productId");
