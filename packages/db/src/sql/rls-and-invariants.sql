-- Multi-Tenant Row-Level Security (RLS), Double-Entry Immutability & Terminal State Guards
-- Run as DB admin after `drizzle-kit push` (auto-chained via `pnpm db:push`).

-- 0. Least-privilege non-superuser role so FORCE RLS is ALWAYS enforced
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

-- 1. Block UPDATE / DELETE on posted & reversed journal_entries and their lines
CREATE OR REPLACE FUNCTION enforce_immutable_posted_journals()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('posted', 'reversed') THEN
      RAISE EXCEPTION 'Posted journal entry % cannot be deleted; create a reversal entry instead.', OLD.id;
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'reversed' THEN
    RAISE EXCEPTION 'Reversed journal entry % is strictly terminal and immutable.', OLD.id;
  END IF;

  IF OLD.status = 'posted' AND (
    NEW.entry_date IS DISTINCT FROM OLD.entry_date OR
    NEW.voucher_no IS DISTINCT FROM OLD.voucher_no OR
    NEW.voucher_type IS DISTINCT FROM OLD.voucher_type OR
    NEW.currency_code IS DISTINCT FROM OLD.currency_code OR
    NEW.status NOT IN ('posted', 'reversed')
  ) THEN
    RAISE EXCEPTION 'Posted journal entry % is immutable; only reversal linkage may update.', OLD.id;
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

-- 2. Terminal state machine guards for PDCs, Warranty Claims, and Voided Invoices
CREATE OR REPLACE FUNCTION enforce_terminal_pdc()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status IN ('cleared', 'void', 'stopped') THEN
    RAISE EXCEPTION 'PDC % is in terminal status (%) and cannot be modified or deleted.', OLD.id, OLD.status;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_terminal_pdc ON post_dated_cheques;
CREATE TRIGGER trg_terminal_pdc
BEFORE UPDATE OR DELETE ON post_dated_cheques
FOR EACH ROW EXECUTE FUNCTION enforce_terminal_pdc();

CREATE OR REPLACE FUNCTION enforce_terminal_claim()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.claim_status IN ('settled', 'rejected') THEN
    RAISE EXCEPTION 'Claim % is in terminal status (%) and cannot be modified or deleted.', OLD.id, OLD.claim_status;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_terminal_claim ON claims;
CREATE TRIGGER trg_terminal_claim
BEFORE UPDATE OR DELETE ON claims
FOR EACH ROW EXECUTE FUNCTION enforce_terminal_claim();

CREATE OR REPLACE FUNCTION enforce_terminal_void_invoice()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status = 'voided' THEN
    RAISE EXCEPTION 'Voided invoice % is terminal and immutable.', OLD.id;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_terminal_void_invoice ON sales_invoices;
CREATE TRIGGER trg_terminal_void_invoice
BEFORE UPDATE OR DELETE ON sales_invoices
FOR EACH ROW EXECUTE FUNCTION enforce_terminal_void_invoice();

-- 3. Numeric + state consistency CHECK constraints
ALTER TABLE journal_lines
  DROP CONSTRAINT IF EXISTS chk_jl_non_negative,
  ADD CONSTRAINT chk_jl_non_negative CHECK (
    debit_base_minor >= 0 AND credit_base_minor >= 0 AND
    debit_txn_minor >= 0 AND credit_txn_minor >= 0 AND
    NOT (debit_base_minor > 0 AND credit_base_minor > 0)
  );

ALTER TABLE post_dated_cheques
  DROP CONSTRAINT IF EXISTS chk_pdc_cleared_has_settlement,
  ADD CONSTRAINT chk_pdc_cleared_has_settlement CHECK (
    status <> 'cleared' OR cleared_settlement_id IS NOT NULL
  );

ALTER TABLE sales_invoices
  DROP CONSTRAINT IF EXISTS chk_si_paid_zero_balance,
  ADD CONSTRAINT chk_si_paid_zero_balance CHECK (
    balance_due_minor >= 0 AND (status <> 'paid' OR balance_due_minor = 0)
  );

ALTER TABLE supplier_bills
  DROP CONSTRAINT IF EXISTS chk_vi_paid_zero_balance,
  ADD CONSTRAINT chk_vi_paid_zero_balance CHECK (
    balance_due_minor >= 0 AND (status <> 'paid' OR balance_due_minor = 0)
  );

ALTER TABLE invoice_unit_slices
  DROP CONSTRAINT IF EXISTS chk_slice_non_negative,
  ADD CONSTRAINT chk_slice_non_negative CHECK (
    remaining_amount_minor >= 0 AND paid_amount_minor >= 0 AND credited_amount_minor >= 0
  );

-- 4. Multi-tenant STRICT RLS (ENABLE + FORCE) on all tenant-scoped tables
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
    'attachments', 'tasks', 'recurring_templates', 'idempotency_keys',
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
