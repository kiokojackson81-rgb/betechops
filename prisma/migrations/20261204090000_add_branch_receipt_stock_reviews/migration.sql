CREATE TYPE "BranchReceiptStockReviewStatus" AS ENUM ('ACCEPTED', 'RETURNED', 'ACKNOWLEDGED');

CREATE TABLE "BranchReceiptStockReview" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "attendantId" TEXT,
  "status" "BranchReceiptStockReviewStatus" NOT NULL,
  "note" TEXT,
  "reviewedById" TEXT NOT NULL,
  "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "acknowledgedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BranchReceiptStockReview_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BranchReceiptStockReview_shopId_receiptId_key" ON "BranchReceiptStockReview"("shopId", "receiptId");
CREATE INDEX "BranchReceiptStockReview_shopId_status_idx" ON "BranchReceiptStockReview"("shopId", "status");
CREATE INDEX "BranchReceiptStockReview_attendantId_status_idx" ON "BranchReceiptStockReview"("attendantId", "status");
