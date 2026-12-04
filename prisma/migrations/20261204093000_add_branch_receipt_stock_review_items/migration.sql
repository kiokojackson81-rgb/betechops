CREATE TYPE "BranchReceiptStockReviewItemAction" AS ENUM ('ACCEPTED', 'RETURNED');

CREATE TABLE "BranchReceiptStockReviewItem" (
  "id" TEXT NOT NULL,
  "reviewId" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "action" "BranchReceiptStockReviewItemAction" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BranchReceiptStockReviewItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BranchReceiptStockReviewItem_reviewId_productId_key" ON "BranchReceiptStockReviewItem"("reviewId", "productId");
CREATE INDEX "BranchReceiptStockReviewItem_productId_idx" ON "BranchReceiptStockReviewItem"("productId");
ALTER TABLE "BranchReceiptStockReviewItem" ADD CONSTRAINT "BranchReceiptStockReviewItem_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "BranchReceiptStockReview"("id") ON DELETE CASCADE ON UPDATE CASCADE;
