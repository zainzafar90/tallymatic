-- Drops unmanaged composite tenant FKs right before drizzle-kit push so push never fails with 2BP01.
-- Immediately recreated atomically by src/sql/rls-and-invariants.sql right after push.
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT conrelid::regclass AS tbl, conname
    FROM pg_constraint
    WHERE contype = 'f'
      AND conname LIKE 'fk_%_org_%'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', rec.tbl, rec.conname);
  END LOOP;
END $$;
