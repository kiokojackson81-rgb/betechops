ALTER TABLE "BranchStockRequest"
  ADD COLUMN "buyingPrice" DOUBLE PRECISION,
  ADD CONSTRAINT "restock_buying_price_range"
    CHECK ("buyingPrice" > 0 AND "buyingPrice" <= 10000000);
