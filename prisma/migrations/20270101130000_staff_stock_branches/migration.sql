-- Reconcile current staff only. Admin access and marketplace assignments are independent.
DO $$
DECLARE
  nairobi text;
  mombasa text;
  staff_ids text[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE "isActive" AND "role" IN ('ATTENDANT', 'SUPERVISOR')) THEN
    RETURN;
  END IF;
  SELECT "id" INTO STRICT nairobi FROM "Shop"
  WHERE "isActive" AND "platform" = 'POS'
    AND ("name" ILIKE '%nairobi%' OR "location" ILIKE '%nairobi%');
  SELECT "id" INTO STRICT mombasa FROM "Shop"
  WHERE "isActive" AND "platform" = 'POS'
    AND ("name" ILIKE '%mombasa%' OR "location" ILIKE '%mombasa%');
  IF nairobi = mombasa THEN
    RAISE EXCEPTION 'Expected separate Nairobi and Mombasa branches';
  END IF;

  -- Leave ambiguous Lydia accounts untouched until the Mombasa login is confirmed.
  SELECT array_agg("id") INTO staff_ids FROM "User"
  WHERE "isActive" AND "role" IN ('ATTENDANT', 'SUPERVISOR')
    AND NOT (coalesce("name",'') ~* '\mlydia\M' OR split_part(coalesce("email",''), '@', 1) ~* '^lydia([._-]|$)');
  IF NOT EXISTS (
    SELECT 1 FROM "User" WHERE "id" = ANY(staff_ids) AND lower("email") = 'benjamin@betech.co.ke'
  ) THEN
    RAISE NOTICE 'No active Benjamin account in this environment';
  END IF;

  INSERT INTO "UserShop" ("id", "userId", "shopId", "roleAtShop")
  SELECT gen_random_uuid()::text, "id", nairobi, 'ATTENDANT'
  FROM "User" WHERE "id" = ANY(staff_ids)
  ON CONFLICT ("userId", "shopId") DO NOTHING;

  DELETE FROM "UserShop" WHERE "userId" = ANY(staff_ids) AND "shopId" = mombasa;
  DELETE FROM "ShopAssignment" WHERE "userId" = ANY(staff_ids) AND "shopId" = mombasa;
  IF EXISTS (
    SELECT 1 FROM "User" u WHERE u."id" = ANY(staff_ids)
      AND NOT EXISTS (
        SELECT 1 FROM "UserShop" a WHERE a."userId" = u."id" AND a."shopId" = nairobi
      )
  ) THEN
    RAISE EXCEPTION 'Incomplete branch assignments';
  END IF;
END $$;
