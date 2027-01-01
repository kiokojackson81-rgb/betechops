-- Make the Nairobi workspace available without assigning users or copying stock.
-- Reuse a pre-existing Nairobi POS branch if one is already present.
DO $$
DECLARE
  nairobi_id TEXT;
BEGIN
  SELECT "id" INTO nairobi_id
  FROM "Shop"
  WHERE "platform" = 'POS'
    AND ("name" ILIKE '%nairobi%' OR COALESCE("location", '') ILIKE '%nairobi%')
    AND ("isActive" = true OR (
      NOT EXISTS (SELECT 1 FROM "UserShop" WHERE "shopId" = "Shop"."id")
      AND NOT EXISTS (SELECT 1 FROM "ShopAssignment" WHERE "shopId" = "Shop"."id")
    ))
  ORDER BY "isActive" DESC, "createdAt" ASC, "id" ASC
  LIMIT 1;

  IF nairobi_id IS NULL THEN
    INSERT INTO "Shop" ("id", "name", "location", "platform", "isActive", "createdAt", "updatedAt")
    VALUES ('pos_nairobi_stock_' || (extract(epoch FROM clock_timestamp()) * 1000000)::bigint::text, 'Betech Solar Nairobi', 'Nairobi', 'POS', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
  ELSE
    UPDATE "Shop" SET "isActive" = true, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = nairobi_id AND "isActive" = false;
  END IF;
END $$;
