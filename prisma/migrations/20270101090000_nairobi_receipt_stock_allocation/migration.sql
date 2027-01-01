CREATE TABLE "NairobiReceiptStockAllocation" (
  "id" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "lines" JSONB NOT NULL,
  "submittedBy" TEXT NOT NULL,
  "reviewStatus" TEXT NOT NULL DEFAULT 'PENDING',
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NairobiReceiptStockAllocation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NairobiReceiptStockAllocation_receiptId_key" ON "NairobiReceiptStockAllocation"("receiptId");
CREATE INDEX "NairobiReceiptStockAllocation_shopId_reviewStatus_createdAt_idx" ON "NairobiReceiptStockAllocation"("shopId", "reviewStatus", "createdAt");
