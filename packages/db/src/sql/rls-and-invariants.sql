-- Multi-Tenant Row-Level Security (RLS) + Double-Entry Immutability Guards
-- Run as DB admin after `drizzle-kit push` on VPS / local PostgreSQL 16.

-- 0. Create least-privilege non-superuser application role so RLS is ALWAYS enforced
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tallymatic_app') THEN
    CREATE ROLE tallymatic_app LOGIN PASSWORD 'tallymatic_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO tallymatic_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tallymatic_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tallymatic_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tallymatic_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO tallymatic_app;

-- 1. Block UPDATE / DELETE on posted journal_entries and their journal_lines
CREATE OR REPLACE FUNCTION enforce_immutable_posted_journals()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'posted' OR OLD.status = 'reversed' THEN
      RAISE EXCEPTION 'Posted journal entry % cannot be deleted; create a reversal entry instead.', OLD.id;
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'posted' AND (
      NEW.entry_date IS DISTINCT FROM OLD.entry_date OR
      NEW.voucher_no IS DISTINCT FROM OLD.voucher_no OR
      NEW.voucher_type IS DISTINCT FROM OLD.voucher_type OR
      NEW.currency_code IS DISTINCT FROM OLD.currency_code
    ) THEN
      RAISE EXCEPTION 'Posted journal entry % is immutable; only reversal linkage may update.', OLD.id;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_journal_entries ON journal_entries;
CREATE TRIGGER trg_immutable_journal_entries
BEFORE UPDATE OR DELETE ON journal_entries
FOR EACH ROW EXECUTE FUNCTION enforce_immutable_posted_journals();

CREATE OR REPLACE FUNCTION enforce_immutable_journal_lines()
RETURNS TRIGGER AS $$
DECLARE
  parent_status TEXT;
BEGIN
  SELECT status INTO parent_status FROM journal_entries WHERE id = OLD.journal_entry_id;
  IF parent_status IN ('posted', 'reversed') THEN
    RAISE EXCEPTION 'Journal lines for posted entry % are immutable.', OLD.journal_entry_id;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_journal_lines ON journal_lines;
CREATE TRIGGER trg_immutable_journal_lines
BEFORE UPDATE OR DELETE ON journal_lines
FOR EACH ROW EXECUTE FUNCTION enforce_immutable_journal_lines();

-- 2. Enforce non-negative debit/credit & single-sided lines at DB level
ALTER TABLE journal_lines
  DROP CONSTRAINT IF EXISTS chk_jl_non_negative,
  ADD CONSTRAINT chk_jl_non_negative CHECK (
    debit_base_minor >= 0 AND credit_base_minor >= 0 AND
    debit_txn_minor >= 0 AND credit_txn_minor >= 0 AND
    NOT (debit_base_minor > 0 AND credit_base_minor > 0)
  );

-- 3. Multi-tenant STRICT RLS (ENABLE + FORCE) on all tenant-scoped tables
-- Requires `SELECT set_config('app.current_org_id', '<uuid>', true)` inside every request tx.
DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'branches', 'roles', 'role_permissions', 'org_member_policies', 'api_keys',
    'account_sections', 'accounts', 'document_sequences', 'journal_entries', 'journal_lines',
    'business_units', 'invoice_unit_slices', 'receipt_unit_allocations', 'inter_unit_clearing_entries',
    'employees', 'sales_targets', 'customers', 'suppliers',
    'warehouses', 'categories', 'uoms', 'products', 'product_uoms',
    'stock_lots', 'inventory_cost_layers', 'cost_layer_consumptions',
    'sales_orders', 'sales_invoices', 'sales_invoice_lines', 'sales_receipts',
    'purchase_orders', 'purchase_order_lines', 'supplier_bills', 'supplier_payments',
    'post_dated_cheques', 'cheque_books', 'bank_reconciliations',
    'claims', 'tax_regions', 'tax_rates', 'approval_requests', 'audit_logs',
    'attachments', 'tasks', 'recurring_templates',
    'projects', 'budgets', 'fixed_assets', 'boms', 'letters_of_credit', 'landed_costs'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO tallymatic_app USING (organization_id = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid)',
      tbl
    );
  END LOOP;
END $$;
