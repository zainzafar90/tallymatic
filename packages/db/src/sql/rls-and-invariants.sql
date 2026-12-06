-- Multi-Tenant Row-Level Security (RLS), Composite Tenant FKs, Atomic Journal Finalization & Terminal Guards
-- Always executed via `pnpm db:push` with `-v ON_ERROR_STOP=1 -v app_password=...` as DB admin.

-- 0. Least-privilege non-superuser role so FORCE RLS is ALWAYS enforced (applies POSTGRES_APP_PASSWORD)
SELECT set_config('app.bootstrap_password', :'app_password', false);

DO $$
DECLARE
  app_pw TEXT := current_setting('app.bootstrap_password', true);
BEGIN
  IF app_pw IS NULL OR length(app_pw) = 0 THEN
    RAISE EXCEPTION 'app_password psql variable must be set (via POSTGRES_APP_PASSWORD).';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tallymatic_app') THEN
    EXECUTE format(
      'CREATE ROLE tallymatic_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT',
      app_pw
    );
  ELSE
    EXECUTE format('ALTER ROLE tallymatic_app WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', app_pw);
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO tallymatic_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tallymatic_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO tallymatic_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tallymatic_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO tallymatic_app;

-- 1. Atomic Journal Entry finalization, reversal-link verification & strict immutability
CREATE OR REPLACE FUNCTION enforce_immutable_posted_journals()
RETURNS TRIGGER AS $$
DECLARE
  line_count INT;
  sum_dr_base BIGINT;
  sum_cr_base BIGINT;
  sum_dr_txn BIGINT;
  sum_cr_txn BIGINT;
  rev_exists INT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'Journal entries must be inserted as draft and finalized after lines (attempted %).', NEW.status;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('posted', 'reversed') THEN
      RAISE EXCEPTION 'Posted journal entry % cannot be deleted; create a reversal entry instead.', OLD.id;
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'reversed' THEN
    RAISE EXCEPTION 'Reversed journal entry % is strictly terminal and immutable.', OLD.id;
  END IF;

  -- Non-posted rows may only transition to posted after passing balanced multi-line verification
  IF OLD.status IN ('draft', 'pending_approval') THEN
    IF NEW.status IN ('draft', 'pending_approval') THEN
      RETURN NEW;
    END IF;

    IF NEW.status <> 'posted' THEN
      RAISE EXCEPTION 'Draft journal entry % cannot transition directly to %.', OLD.id, NEW.status;
    END IF;

    SELECT
      COUNT(*),
      COALESCE(SUM(debit_base_minor), 0),
      COALESCE(SUM(credit_base_minor), 0),
      COALESCE(SUM(debit_txn_minor), 0),
      COALESCE(SUM(credit_txn_minor), 0)
    INTO line_count, sum_dr_base, sum_cr_base, sum_dr_txn, sum_cr_txn
    FROM journal_lines
    WHERE journal_entry_id = OLD.id;

    IF line_count < 2 THEN
      RAISE EXCEPTION 'Journal entry % requires at least 2 lines before posting.', OLD.id;
    END IF;
    IF sum_dr_base <= 0 OR sum_dr_base <> sum_cr_base OR sum_dr_txn <> sum_cr_txn THEN
      RAISE EXCEPTION 'Journal entry % is unbalanced (base dr=% cr=%, txn dr=% cr=%).',
        OLD.id, sum_dr_base, sum_cr_base, sum_dr_txn, sum_cr_txn;
    END IF;
    RETURN NEW;
  END IF;

  -- Posted headers are frozen; only posted -> reversed with a valid same-org linked reversal is permitted
  IF OLD.status = 'posted' THEN
    IF NEW.status <> 'reversed' THEN
      RAISE EXCEPTION 'Posted journal entry % is immutable; only transition to reversed is allowed.', OLD.id;
    END IF;

    IF (
      NEW.organization_id IS DISTINCT FROM OLD.organization_id OR
      NEW.branch_id IS DISTINCT FROM OLD.branch_id OR
      NEW.voucher_type IS DISTINCT FROM OLD.voucher_type OR
      NEW.voucher_no IS DISTINCT FROM OLD.voucher_no OR
      NEW.entry_date IS DISTINCT FROM OLD.entry_date OR
      NEW.reference IS DISTINCT FROM OLD.reference OR
      NEW.memo IS DISTINCT FROM OLD.memo OR
      NEW.currency_code IS DISTINCT FROM OLD.currency_code OR
      NEW.exchange_rate IS DISTINCT FROM OLD.exchange_rate OR
      NEW.reversal_of_entry_id IS DISTINCT FROM OLD.reversal_of_entry_id
    ) THEN
      RAISE EXCEPTION 'Posted journal entry % header fields are immutable.', OLD.id;
    END IF;

    IF NEW.reversed_by_entry_id IS NULL OR NEW.reversed_by_entry_id = OLD.id THEN
      RAISE EXCEPTION 'Reversing journal entry % requires a distinct reversed_by_entry_id.', OLD.id;
    END IF;

    SELECT COUNT(*) INTO rev_exists
    FROM journal_entries
    WHERE id = NEW.reversed_by_entry_id
      AND organization_id = OLD.organization_id
      AND status = 'posted'
      AND reversal_of_entry_id = OLD.id;

    IF rev_exists = 0 THEN
      RAISE EXCEPTION 'Reversal entry % must be a posted same-org entry with reversal_of_entry_id = %.', NEW.reversed_by_entry_id, OLD.id;
    END IF;

    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Unhandled journal status transition % -> %.', OLD.status, NEW.status;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_journal_entries ON journal_entries;
CREATE TRIGGER trg_immutable_journal_entries
BEFORE INSERT OR UPDATE OR DELETE ON journal_entries
FOR EACH ROW EXECUTE FUNCTION enforce_immutable_posted_journals();

-- Block INSERT, UPDATE (source & destination), and DELETE of journal_lines while locking parent header
CREATE OR REPLACE FUNCTION enforce_immutable_journal_lines()
RETURNS TRIGGER AS $$
DECLARE
  parent_status TEXT;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT status INTO parent_status FROM journal_entries WHERE id = OLD.journal_entry_id FOR SHARE;
    IF parent_status IN ('posted', 'reversed') THEN
      RAISE EXCEPTION 'Journal lines for posted entry % are immutable.', OLD.journal_entry_id;
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    IF TG_OP = 'INSERT' OR NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id THEN
      SELECT status INTO parent_status FROM journal_entries WHERE id = NEW.journal_entry_id FOR SHARE;
      IF parent_status IN ('posted', 'reversed') THEN
        RAISE EXCEPTION 'Journal lines for posted entry % are immutable.', NEW.journal_entry_id;
      END IF;
    END IF;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_journal_lines ON journal_lines;
CREATE TRIGGER trg_immutable_journal_lines
BEFORE INSERT OR UPDATE OR DELETE ON journal_lines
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

-- Branchless voucher uniqueness (closes PostgreSQL NULL distinctness hole on nullable branch_id)
CREATE UNIQUE INDEX IF NOT EXISTS uq_je_org_voucher_branchless
  ON journal_entries (organization_id, voucher_type, voucher_no)
  WHERE branch_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_si_org_num_branchless
  ON sales_invoices (organization_id, doc_type, invoice_number)
  WHERE branch_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_sr_org_voucher_branchless
  ON sales_receipts (organization_id, doc_type, voucher_no)
  WHERE branch_id IS NULL;

-- 4. Composite (organization_id, id) unique anchors + complete tenant-scoped FKs (FK checks bypass RLS)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_branches_org_id') THEN
    ALTER TABLE branches ADD CONSTRAINT uq_branches_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_roles_org_id') THEN
    ALTER TABLE roles ADD CONSTRAINT uq_roles_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_business_units_org_id') THEN
    ALTER TABLE business_units ADD CONSTRAINT uq_business_units_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_customers_org_id') THEN
    ALTER TABLE customers ADD CONSTRAINT uq_customers_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_accounts_org_id') THEN
    ALTER TABLE accounts ADD CONSTRAINT uq_accounts_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_journal_entries_org_id') THEN
    ALTER TABLE journal_entries ADD CONSTRAINT uq_journal_entries_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_warehouses_org_id') THEN
    ALTER TABLE warehouses ADD CONSTRAINT uq_warehouses_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_products_org_id') THEN
    ALTER TABLE products ADD CONSTRAINT uq_products_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_stock_lots_org_id') THEN
    ALTER TABLE stock_lots ADD CONSTRAINT uq_stock_lots_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_sales_invoices_org_id') THEN
    ALTER TABLE sales_invoices ADD CONSTRAINT uq_sales_invoices_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_sales_invoice_lines_org_id') THEN
    ALTER TABLE sales_invoice_lines ADD CONSTRAINT uq_sales_invoice_lines_org_id UNIQUE (organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_omp_org_role') THEN
    ALTER TABLE org_member_policies ADD CONSTRAINT fk_omp_org_role
      FOREIGN KEY (organization_id, role_id) REFERENCES roles (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_jl_org_entry') THEN
    ALTER TABLE journal_lines ADD CONSTRAINT fk_jl_org_entry
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_jl_org_account') THEN
    ALTER TABLE journal_lines ADD CONSTRAINT fk_jl_org_account
      FOREIGN KEY (organization_id, account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_jl_org_unit') THEN
    ALTER TABLE journal_lines ADD CONSTRAINT fk_jl_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_si_org_branch') THEN
    ALTER TABLE sales_invoices ADD CONSTRAINT fk_si_org_branch
      FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_si_org_customer') THEN
    ALTER TABLE sales_invoices ADD CONSTRAINT fk_si_org_customer
      FOREIGN KEY (organization_id, customer_id) REFERENCES customers (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sil_org_invoice') THEN
    ALTER TABLE sales_invoice_lines ADD CONSTRAINT fk_sil_org_invoice
      FOREIGN KEY (organization_id, invoice_id) REFERENCES sales_invoices (organization_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sil_org_product') THEN
    ALTER TABLE sales_invoice_lines ADD CONSTRAINT fk_sil_org_product
      FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sil_org_unit') THEN
    ALTER TABLE sales_invoice_lines ADD CONSTRAINT fk_sil_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sil_org_lot') THEN
    ALTER TABLE sales_invoice_lines ADD CONSTRAINT fk_sil_org_lot
      FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lots (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ius_org_unit') THEN
    ALTER TABLE invoice_unit_slices ADD CONSTRAINT fk_ius_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_claims_org_unit') THEN
    ALTER TABLE claims ADD CONSTRAINT fk_claims_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_claims_org_invoice') THEN
    ALTER TABLE claims ADD CONSTRAINT fk_claims_org_invoice
      FOREIGN KEY (organization_id, source_invoice_id) REFERENCES sales_invoices (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_claims_org_line') THEN
    ALTER TABLE claims ADD CONSTRAINT fk_claims_org_line
      FOREIGN KEY (organization_id, source_invoice_line_id) REFERENCES sales_invoice_lines (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_claims_org_product') THEN
    ALTER TABLE claims ADD CONSTRAINT fk_claims_org_product
      FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_claims_org_qlot') THEN
    ALTER TABLE claims ADD CONSTRAINT fk_claims_org_qlot
      FOREIGN KEY (organization_id, quarantine_lot_id) REFERENCES stock_lots (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pdc_org_bank') THEN
    ALTER TABLE post_dated_cheques ADD CONSTRAINT fk_pdc_org_bank
      FOREIGN KEY (organization_id, bank_account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lots_org_wh') THEN
    ALTER TABLE stock_lots ADD CONSTRAINT fk_lots_org_wh
      FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lots_org_prod') THEN
    ALTER TABLE stock_lots ADD CONSTRAINT fk_lots_org_prod
      FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_uoms_org_id') THEN
    ALTER TABLE uoms ADD CONSTRAINT uq_uoms_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_tax_regions_org_id') THEN
    ALTER TABLE tax_regions ADD CONSTRAINT uq_tax_regions_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_omp_org_user') THEN
    ALTER TABLE org_member_policies ADD CONSTRAINT uq_omp_org_user UNIQUE (organization_id, user_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_st_org_from_wh') THEN
    ALTER TABLE stock_transfers ADD CONSTRAINT fk_st_org_from_wh
      FOREIGN KEY (organization_id, from_warehouse_id) REFERENCES warehouses (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_st_org_to_wh') THEN
    ALTER TABLE stock_transfers ADD CONSTRAINT fk_st_org_to_wh
      FOREIGN KEY (organization_id, to_warehouse_id) REFERENCES warehouses (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_st_org_prod') THEN
    ALTER TABLE stock_transfers ADD CONSTRAINT fk_st_org_prod
      FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_st_org_unit') THEN
    ALTER TABLE stock_transfers ADD CONSTRAINT fk_st_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fxr_org_acct') THEN
    ALTER TABLE fx_revaluations ADD CONSTRAINT fk_fxr_org_acct
      FOREIGN KEY (organization_id, account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fxr_org_je') THEN
    ALTER TABLE fx_revaluations ADD CONSTRAINT fk_fxr_org_je
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_foe_org_inv') THEN
    ALTER TABLE fiscal_outbox_events ADD CONSTRAINT fk_foe_org_inv
      FOREIGN KEY (organization_id, invoice_id) REFERENCES sales_invoices (organization_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pu_org_prod') THEN
    ALTER TABLE product_uoms ADD CONSTRAINT fk_pu_org_prod
      FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pu_org_uom') THEN
    ALTER TABLE product_uoms ADD CONSTRAINT fk_pu_org_uom
      FOREIGN KEY (organization_id, uom_id) REFERENCES uoms (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_rp_org_role') THEN
    ALTER TABLE role_permissions ADD CONSTRAINT fk_rp_org_role
      FOREIGN KEY (organization_id, role_id) REFERENCES roles (organization_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_tr_org_region') THEN
    ALTER TABLE tax_rates ADD CONSTRAINT fk_tr_org_region
      FOREIGN KEY (organization_id, region_id) REFERENCES tax_regions (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_tasks_org_assignee') THEN
    ALTER TABLE tasks ADD CONSTRAINT fk_tasks_org_assignee
      FOREIGN KEY (organization_id, assignee_id) REFERENCES org_member_policies (organization_id, user_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_st_diff_wh') THEN
    ALTER TABLE stock_transfers ADD CONSTRAINT chk_st_diff_wh CHECK (from_warehouse_id <> to_warehouse_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_st_pos_qty') THEN
    ALTER TABLE stock_transfers ADD CONSTRAINT chk_st_pos_qty CHECK (qty_base > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_st_nonneg_cost') THEN
    ALTER TABLE stock_transfers ADD CONSTRAINT chk_st_nonneg_cost CHECK (total_cost_minor >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_fx_pos_rate') THEN
    ALTER TABLE exchange_rates ADD CONSTRAINT chk_fx_pos_rate CHECK (rate_to_base > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_fxr_pos_rate') THEN
    ALTER TABLE fx_revaluations ADD CONSTRAINT chk_fxr_pos_rate CHECK (closing_rate > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pu_pos_factor') THEN
    ALTER TABLE product_uoms ADD CONSTRAINT chk_pu_pos_factor CHECK (conversion_factor > 0);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_approvals_pending_entity
  ON approval_requests (organization_id, entity_type, entity_id)
  WHERE status = 'pending';

-- 5. Multi-tenant STRICT RLS (ENABLE + FORCE) on all tenant-scoped tables
DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'org_subscriptions', 'org_addons',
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
    'stock_transfers', 'exchange_rates', 'fx_revaluations', 'fiscal_outbox_events',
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
