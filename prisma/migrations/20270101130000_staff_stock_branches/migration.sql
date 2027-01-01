-- Reconcile current staff only. Admin access and marketplace assignments are independent.
DO $$
DECLARE
  nairobi text;
  mombasa text;
  lydia text;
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

  -- Require one identifiable Lydia with an existing Mombasa assignment.
  SELECT "id" INTO STRICT lydia FROM "User"
  WHERE "isActive" AND "role" IN ('ATTENDANT', 'SUPERVISOR')
    AND ("name" ~* '\mlydia\M' OR split_part("email", '@', 1) ~* '^lydia([._-]|$)');
  IF NOT EXISTS (
    SELECT 1 FROM "UserShop" WHERE "userId" = lydia AND "shopId" = mombasa
    UNION ALL
    SELECT 1 FROM "ShopAssignment" WHERE "userId" = lydia AND "shopId" = mombasa
  ) THEN
    RAISE EXCEPTION 'Verify Lydia and her Mombasa assignment before assigning staff';
  END IF;

  INSERT INTO "UserShop" ("id", "userId", "shopId", "roleAtShop")
  SELECT gen_random_uuid()::text, "id", CASE WHEN "id" = lydia THEN mombasa ELSE nairobi END,
         'ATTENDANT'
  FROM "User" WHERE "isActive" AND "role" IN ('ATTENDANT', 'SUPERVISOR')
  ON CONFLICT ("userId", "shopId") DO NOTHING;

  DELETE FROM "UserShop" a USING "User" u
  WHERE a."userId" = u."id" AND u."isActive" AND u."role" IN ('ATTENDANT', 'SUPERVISOR')
    AND a."shopId" = CASE WHEN u."id" = lydia THEN nairobi ELSE mombasa END;

  DELETE FROM "ShopAssignment" a USING "User" u
  WHERE a."userId" = u."id" AND u."isActive" AND u."role" IN ('ATTENDANT', 'SUPERVISOR')
    AND a."shopId" = CASE WHEN u."id" = lydia THEN nairobi ELSE mombasa END;
  IF EXISTS (
    SELECT 1 FROM "User" u
    WHERE u."isActive" AND u."role" IN ('ATTENDANT', 'SUPERVISOR')
      AND NOT EXISTS (
        SELECT 1 FROM "UserShop" a WHERE a."userId" = u."id"
        AND a."shopId" = CASE WHEN u."id" = lydia THEN mombasa ELSE nairobi END
      )
  ) THEN
    RAISE EXCEPTION 'Incomplete branch assignments';
  END IF;
END $$;
