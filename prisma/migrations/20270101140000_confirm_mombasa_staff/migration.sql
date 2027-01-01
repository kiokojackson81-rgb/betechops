-- Correct the confirmed Mombasa account and finish previously deferred assignments.
DO $$
DECLARE
  lydiah CONSTANT text := 'cmx1awd4k000mjs08yrzpeynv';
  nairobi text;
  mombasa text;
  staff record;
  destination text;
  other_branch text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "User" WHERE "id" = lydiah OR lower("email") = 'lydiah@betech.co.ke') THEN
    RETURN;
  END IF;
  PERFORM 1 FROM "User" WHERE "id" = lydiah AND lower("email") = 'lydiah@betech.co.ke'
    AND "isActive" AND "role" IN ('ATTENDANT','SUPERVISOR') FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mombasa account does not match confirmed active staff identity';
  END IF;
  SELECT "id" INTO STRICT nairobi FROM "Shop"
    WHERE "isActive" AND "platform" = 'POS' AND ("name" ILIKE '%nairobi%' OR "location" ILIKE '%nairobi%');
  SELECT "id" INTO STRICT mombasa FROM "Shop"
    WHERE "isActive" AND "platform" = 'POS' AND ("name" ILIKE '%mombasa%' OR "location" ILIKE '%mombasa%');
  IF nairobi = mombasa THEN RAISE EXCEPTION 'Expected two distinct branches'; END IF;

  FOR staff IN SELECT "id" FROM "User"
    WHERE "isActive" AND "role" IN ('ATTENDANT','SUPERVISOR')
      AND ("id" = lydiah OR "name" ~* '\mlydia\M' OR split_part("email",'@',1) ~* '^lydia([._-]|$)')
  LOOP
    destination := CASE WHEN staff."id" = lydiah THEN mombasa ELSE nairobi END;
    other_branch := CASE WHEN staff."id" = lydiah THEN nairobi ELSE mombasa END;
    INSERT INTO "UserShop" ("id","userId","shopId","roleAtShop")
      VALUES (gen_random_uuid()::text,staff."id",destination,'ATTENDANT')
      ON CONFLICT ("userId","shopId") DO NOTHING;
    DELETE FROM "UserShop" WHERE "userId" = staff."id" AND "shopId" = other_branch;
    DELETE FROM "ShopAssignment" WHERE "userId" = staff."id" AND "shopId" = other_branch;
    IF NOT EXISTS (SELECT 1 FROM "UserShop" WHERE "userId" = staff."id" AND "shopId" = destination)
      OR EXISTS (SELECT 1 FROM "UserShop" WHERE "userId" = staff."id" AND "shopId" = other_branch)
      OR EXISTS (SELECT 1 FROM "ShopAssignment" WHERE "userId" = staff."id" AND "shopId" = other_branch)
    THEN RAISE EXCEPTION 'Incorrect branch assignment'; END IF;
  END LOOP;
END $$;
