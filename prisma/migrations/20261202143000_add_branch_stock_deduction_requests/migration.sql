CREATE TYPE "BranchStockDeductionRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "BranchStockDeductionRequest" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "explanation" TEXT NOT NULL,
  "photoUrl" TEXT NOT NULL,
  "status" "BranchStockDeductionRequestStatus" NOT NULL DEFAULT 'PENDING',
  "requestedById" TEXT NOT NULL,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BranchStockDeductionRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BranchStockDeductionRequest_shopId_status_idx" ON "BranchStockDeductionRequest"("shopId", "status");
CREATE INDEX "BranchStockDeductionRequest_shopId_productId_idx" ON "BranchStockDeductionRequest"("shopId", "productId");
