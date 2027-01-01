ALTER TABLE "BranchStockRequest"
  ALTER COLUMN "productId" DROP NOT NULL,
  ADD COLUMN "requestedName" TEXT,
  ADD CONSTRAINT "stock_request_product_required" CHECK (
    "productId" IS NOT NULL OR
    ("requestedName" IS NOT NULL AND length(trim("requestedName")) > 0 AND "status" IN ('PENDING', 'REJECTED'))
  );
