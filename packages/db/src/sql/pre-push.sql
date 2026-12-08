-- Drops unmanaged composite tenant FKs right before drizzle-kit push so push never fails with 2BP01,
-- and clears derived GL snapshot cache tables so drizzle-kit never blocks on UNIQUE NULLS NOT DISTINCT prompts.
-- Immediately recreated atomically by src/sql/rls-and-invariants.sql right after push.
DO $$
DECLARE
  rec RECORD;
BEGIN
  IF to_regclass('public.account_monthly_snapshots') IS NOT NULL
     AND to_regclass('public.account_month_snapshot_manifests') IS NOT NULL THEN
    TRUNCATE TABLE account_monthly_snapshots, account_month_snapshot_manifests;
  END IF;

  FOR rec IN
    SELECT conrelid::regclass AS tbl, conname
    FROM pg_constraint
    WHERE contype = 'f'
      AND conname LIKE 'fk_%_org_%'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', rec.tbl, rec.conname);
  END LOOP;
END $$;
