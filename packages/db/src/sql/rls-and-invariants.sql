-- Multi-Tenant Row-Level Security (RLS), Composite Tenant FKs, Atomic Journal Finalization & Terminal Guards
-- Always executed via `pnpm db:push` with `-v ON_ERROR_STOP=1 -v app_password=...` as DB admin.

-- 0. Least-privilege non-superuser roles so FORCE RLS is ALWAYS enforced (separate passwords)
\if :{?app_role}
\else
  \set app_role tezaccount_app
\endif
\if :{?auth_role}
\else
  \set auth_role tezaccount_auth
\endif
SELECT 'ok' AS bootstrap_roles_configured
WHERE set_config('app.bootstrap_app_role', :'app_role', false) IS NOT NULL
  AND set_config('app.bootstrap_auth_role', :'auth_role', false) IS NOT NULL
  AND set_config('app.bootstrap_password', :'app_password', false) IS NOT NULL
  AND set_config('app.bootstrap_auth_password', :'auth_password', false) IS NOT NULL;

DO $$
DECLARE
  app_role TEXT := COALESCE(NULLIF(current_setting('app.bootstrap_app_role', true), ''), 'tezaccount_app');
  auth_role TEXT := COALESCE(NULLIF(current_setting('app.bootstrap_auth_role', true), ''), 'tezaccount_auth');
  app_pw TEXT := current_setting('app.bootstrap_password', true);
  auth_pw TEXT := current_setting('app.bootstrap_auth_password', true);
BEGIN
  IF app_role !~ '^[a-z_][a-z0-9_]*$' THEN
    RAISE EXCEPTION 'Invalid app_role identifier: %', app_role;
  END IF;
  IF auth_role !~ '^[a-z_][a-z0-9_]*$' THEN
    RAISE EXCEPTION 'Invalid auth_role identifier: %', auth_role;
  END IF;
  IF app_pw IS NULL OR length(app_pw) = 0 THEN
    RAISE EXCEPTION 'app_password psql variable must be set (via POSTGRES_APP_PASSWORD).';
  END IF;
  IF auth_pw IS NULL OR length(auth_pw) = 0 THEN
    RAISE EXCEPTION 'auth_password psql variable must be set (via POSTGRES_AUTH_PASSWORD).';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
    EXECUTE format(
      'CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT',
      app_role,
      app_pw
    );
  ELSE
    EXECUTE format('ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', app_role, app_pw);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = auth_role) THEN
    EXECUTE format(
      'CREATE ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT',
      auth_role,
      auth_pw
    );
  ELSE
    EXECUTE format('ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', auth_role, auth_pw);
  END IF;

  -- Bound total transaction wall-clock lifetime well below the 24h GL snapshot grace on PG 17+
  IF current_setting('server_version_num')::int >= 170000 THEN
    EXECUTE format('ALTER ROLE %I SET transaction_timeout = ''300s''', app_role);
    EXECUTE format('ALTER ROLE %I SET transaction_timeout = ''300s''', auth_role);
  END IF;

  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', app_role);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', app_role);
  EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', app_role);
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', app_role);
  EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I', app_role);

  -- Least-privilege isolation: Better Auth uses auth_role; app_role cannot read/mutate auth_*, password_hash, or mutate users/plans
  EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE auth_sessions, auth_accounts, auth_verifications, auth_two_factors, users FROM %I', app_role);
  EXECUTE format(
    'GRANT SELECT (id, email, email_verified, name, image, phone, two_factor_enabled, preferred_lens, preferred_locale, created_at, updated_at) ON TABLE users TO %I',
    app_role
  );
  EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON TABLE plans, plan_entitlements FROM %I', app_role);
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', auth_role);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE users, auth_sessions, auth_accounts, auth_verifications, auth_two_factors TO %I', auth_role);
END $$;

-- Seed canonical SaaS plan catalog as admin so tezaccount_app only needs SELECT on plans
INSERT INTO plans (code, name, monthly_price_minor, annual_price_minor, max_users, max_locations)
VALUES
  ('starter', 'Starter Khata', 499900, 4999000, 3, 1),
  ('prime', 'Prime Business', 999900, 9999000, 10, 3),
  ('advanced_plus', 'Advanced Plus', 1999900, 19999000, 25, 10),
  ('executive', 'Executive ERP', 3499900, 34999000, 100, 25),
  ('enterprise_all_unlocked', 'Enterprise All-Unlocked', 0, 0, 500, 100)
ON CONFLICT (code) DO NOTHING;

-- 1. Atomic Journal Entry finalization, reversal-link verification & strict immutability
CREATE OR REPLACE FUNCTION enforce_immutable_posted_journals()
RETURNS TRIGGER AS $$
DECLARE
  line_count INT;
  distinct_currencies INT;
  has_base_only_fx BOOLEAN;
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
      COUNT(DISTINCT UPPER(currency_code)),
      COALESCE(BOOL_OR(debit_txn_minor = 0 AND credit_txn_minor = 0), FALSE),
      COALESCE(SUM(debit_base_minor), 0),
      COALESCE(SUM(credit_base_minor), 0),
      COALESCE(SUM(debit_txn_minor), 0),
      COALESCE(SUM(credit_txn_minor), 0)
    INTO line_count, distinct_currencies, has_base_only_fx, sum_dr_base, sum_cr_base, sum_dr_txn, sum_cr_txn
    FROM journal_lines
    WHERE journal_entry_id = OLD.id;

    IF line_count < 2 THEN
      RAISE EXCEPTION 'Journal entry % requires at least 2 lines before posting.', OLD.id;
    END IF;
    IF sum_dr_base <= 0 OR sum_dr_base <> sum_cr_base THEN
      RAISE EXCEPTION 'Journal entry % base currency is unbalanced (base dr=% cr=%).',
        OLD.id, sum_dr_base, sum_cr_base;
    END IF;
    IF distinct_currencies = 1 AND NOT has_base_only_fx AND OLD.voucher_type <> 'FXR' AND sum_dr_txn <> sum_cr_txn THEN
      RAISE EXCEPTION 'Single-currency journal entry % txn amounts are unbalanced (txn dr=% cr=%).',
        OLD.id, sum_dr_txn, sum_cr_txn;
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

-- Enforce base-currency identity and currency-locked foreign bank accounts on every journal line
CREATE OR REPLACE FUNCTION enforce_journal_line_currency()
RETURNS TRIGGER AS $$
DECLARE
  org_base TEXT;
  acct_currency TEXT;
  acct_is_bank BOOLEAN;
  line_currency TEXT := UPPER(NEW.currency_code);
BEGIN
  SELECT UPPER(base_currency) INTO org_base
  FROM organizations
  WHERE id = NEW.organization_id;

  IF org_base IS NULL THEN
    org_base := 'PKR';
  END IF;

  IF line_currency = org_base THEN
    IF NEW.exchange_rate <> 1 OR NEW.debit_txn_minor <> NEW.debit_base_minor OR NEW.credit_txn_minor <> NEW.credit_base_minor THEN
      RAISE EXCEPTION 'Base-currency journal line (%) must have exchange_rate=1 and txn=base.', line_currency;
    END IF;
  END IF;

  SELECT UPPER(currency_code), is_bank_or_cash INTO acct_currency, acct_is_bank
  FROM accounts
  WHERE id = NEW.account_id AND organization_id = NEW.organization_id;

  IF acct_is_bank AND acct_currency IS NOT NULL AND acct_currency <> org_base AND line_currency <> acct_currency THEN
    RAISE EXCEPTION 'Foreign bank account (%) only accepts % postings (got %).', NEW.account_id, acct_currency, line_currency;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_journal_line_currency ON journal_lines;
CREATE TRIGGER trg_journal_line_currency
BEFORE INSERT OR UPDATE ON journal_lines
FOR EACH ROW EXECUTE FUNCTION enforce_journal_line_currency();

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

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_claim_surplus' AND conrelid = 'claims'::regclass) THEN
    ALTER TABLE claims ADD CONSTRAINT chk_claim_surplus CHECK (
      (customer_credit_leftover_minor IS NULL AND cash_refund_minor IS NULL)
      OR (customer_credit_leftover_minor IS NOT NULL AND cash_refund_minor IS NOT NULL
        AND customer_credit_leftover_minor >= 0 AND cash_refund_minor >= 0
        AND (customer_credit_leftover_minor = 0 OR cash_refund_minor = 0)
        AND customer_credit_leftover_minor + cash_refund_minor <= approved_amount_minor)
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_claim_supplier_outcome' AND conrelid = 'claims'::regclass) THEN
    ALTER TABLE claims ADD CONSTRAINT chk_claim_supplier_outcome CHECK (
      supplier_rma_outcome IS NULL OR (
        claim_status = 'settled' AND quarantine_lot_id IS NOT NULL
        AND resolution IN ('direct_swap', 'invoice_credit')
        AND supplier_rma_outcome IN ('supplier_replacement', 'supplier_credit', 'written_off')
      )
    );
  END IF;
END $$;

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

CREATE OR REPLACE FUNCTION enforce_dispatch_reversal()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.dispatch_voided_on IS NOT NULL THEN
    RAISE EXCEPTION 'A voided Goods Dispatch Note is immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.dispatch_voided_on IS NOT NULL AND
      (NEW.doc_type <> 'GDN' OR NEW.status <> 'cancelled'
       OR (NEW.linked_invoice_id IS NOT NULL AND (TG_OP <> 'UPDATE' OR OLD.status <> 'invoiced'
           OR NEW.linked_invoice_id IS DISTINCT FROM OLD.linked_invoice_id))
       OR NEW.dispatch_voided_on::date < NEW.doc_date::date) THEN
    RAISE EXCEPTION 'Invalid Goods Dispatch Note reversal';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_dispatch_reversal ON fulfillment_notes;
CREATE TRIGGER trg_dispatch_reversal
BEFORE INSERT OR UPDATE OR DELETE ON fulfillment_notes
FOR EACH ROW EXECUTE FUNCTION enforce_dispatch_reversal();

CREATE INDEX IF NOT EXISTS idx_gdn_order ON fulfillment_notes (organization_id, source_order_id)
WHERE doc_type = 'GDN';

CREATE OR REPLACE FUNCTION enforce_sales_order_progress()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status IN ('fulfilled', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot leave terminal Sales Order status %', OLD.status USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.doc_type = 'SO' AND NEW.status IN ('partially_dispatched', 'partially_invoiced') AND NOT EXISTS (
    SELECT FROM sales_order_lines WHERE organization_id = NEW.organization_id AND order_id = NEW.id
      HAVING bool_and(qty_invoiced <= qty_dispatched) AND
        CASE WHEN NEW.status = 'partially_dispatched'
          THEN max(qty_invoiced) = 0 AND max(qty_dispatched) > 0 AND bool_or(qty_dispatched < qty_ordered)
          ELSE max(qty_invoiced) > 0 AND bool_or(qty_invoiced < qty_ordered)
        END
  ) THEN
    RAISE EXCEPTION 'Invalid partial Sales Order quantities' USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.doc_type = 'SO' AND NEW.status = 'fulfilled' AND (
    NOT EXISTS (SELECT FROM sales_order_lines WHERE organization_id = NEW.organization_id AND order_id = NEW.id)
    OR EXISTS (
      SELECT FROM sales_order_lines WHERE organization_id = NEW.organization_id AND order_id = NEW.id
        AND (qty_dispatched <> qty_ordered OR qty_invoiced <> qty_ordered)
    )
  ) THEN
    RAISE EXCEPTION 'Incomplete Sales Order cannot be fulfilled' USING ERRCODE = '23514';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sales_order_progress ON sales_orders;
CREATE TRIGGER trg_sales_order_progress
BEFORE UPDATE OF status OR DELETE ON sales_orders
FOR EACH ROW EXECUTE FUNCTION enforce_sales_order_progress();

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
    exchange_rate > 0 AND
    debit_base_minor >= 0 AND credit_base_minor >= 0 AND
    debit_txn_minor >= 0 AND credit_txn_minor >= 0 AND
    NOT (debit_base_minor > 0 AND credit_base_minor > 0) AND
    NOT (debit_txn_minor > 0 AND credit_txn_minor > 0)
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

-- Idempotent backfill of opening_balance origin for legacy AR/AP opening documents
WITH documents AS (
  SELECT id, organization_id, journal_entry_id, invoice_number AS number, total_minor,
         'customer' AS party_type, customer_id AS party_id
    FROM sales_invoices
   WHERE doc_type = 'SI' AND origin = 'transaction' AND status <> 'voided'
  UNION ALL
  SELECT id, organization_id, journal_entry_id, bill_number, total_minor, 'supplier', supplier_id
    FROM supplier_bills
   WHERE doc_type = 'VI' AND origin = 'transaction' AND status <> 'voided'
), verified AS (
  SELECT d.id, d.organization_id, d.party_type
    FROM documents d
    JOIN journal_entries je ON (je.organization_id, je.id) = (d.organization_id, d.journal_entry_id)
    JOIN journal_lines jl ON (jl.organization_id, jl.journal_entry_id) = (je.organization_id, je.id)
    JOIN accounts a ON (a.organization_id, a.id) = (jl.organization_id, jl.account_id)
   WHERE je.voucher_type = 'JN' AND je.status = 'posted' AND je.reversal_of_entry_id IS NULL
     AND (je.source_entity_type = 'opening_balance'
          OR (je.source_entity_type IS NULL AND je.reference = d.number
              AND je.memo LIKE initcap(d.party_type) || ' Opening Balance%'))
   GROUP BY d.id, d.organization_id, d.party_type, d.party_id, d.total_minor
  HAVING COUNT(*) = 2 AND d.total_minor > 0
     AND BOOL_OR(jl.party_type = d.party_type AND jl.party_id = d.party_id AND
          CASE WHEN d.party_type = 'customer' THEN a.code = '230201' AND jl.debit_base_minor = d.total_minor
               ELSE a.code = '120101' AND jl.credit_base_minor = d.total_minor END)
     AND BOOL_OR(a.code = '310201' AND
          CASE WHEN d.party_type = 'customer' THEN jl.credit_base_minor = d.total_minor
               ELSE jl.debit_base_minor = d.total_minor END)
), customer_openings AS (
  UPDATE sales_invoices si
     SET origin = 'opening_balance'
    FROM verified v
   WHERE v.party_type = 'customer' AND (si.organization_id, si.id) = (v.organization_id, v.id)
)
UPDATE supplier_bills sb
   SET origin = 'opening_balance'
  FROM verified v
 WHERE v.party_type = 'supplier' AND (sb.organization_id, sb.id) = (v.organization_id, v.id);

ALTER TABLE sales_invoices
  DROP CONSTRAINT IF EXISTS chk_si_origin,
  ADD CONSTRAINT chk_si_origin CHECK (origin IN ('transaction', 'opening_balance'));

ALTER TABLE supplier_bills
  DROP CONSTRAINT IF EXISTS chk_vi_origin,
  ADD CONSTRAINT chk_vi_origin CHECK (origin IN ('transaction', 'opening_balance'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_si_opening_org_cust_ref
  ON sales_invoices (organization_id, customer_id, LOWER(reference))
  WHERE origin = 'opening_balance'
    AND status <> 'voided'
    AND reference IS NOT NULL
    AND reference <> ''
    AND UPPER(reference) <> 'OPENING-BALANCE';

CREATE UNIQUE INDEX IF NOT EXISTS uq_vi_opening_org_sup_ref
  ON supplier_bills (organization_id, supplier_id, LOWER(reference))
  WHERE origin = 'opening_balance'
    AND status <> 'voided'
    AND reference IS NOT NULL
    AND reference <> ''
    AND UPPER(reference) <> 'OPENING-BALANCE';

-- Idempotent backfill of native txn columns for legacy base-currency documents
UPDATE supplier_bills sb
SET subtotal_txn_minor = sb.subtotal_minor,
    tax_txn_minor = sb.tax_minor,
    total_txn_minor = sb.total_minor,
    paid_txn_minor = sb.paid_minor,
    balance_due_txn_minor = sb.balance_due_minor
FROM organizations o
WHERE o.id = sb.organization_id
  AND UPPER(sb.currency_code) = UPPER(o.base_currency)
  AND (
    (sb.total_txn_minor = 0 AND sb.total_minor > 0)
    OR sb.subtotal_txn_minor <> sb.subtotal_minor
    OR sb.tax_txn_minor <> sb.tax_minor
    OR sb.total_txn_minor <> sb.total_minor
    OR sb.paid_txn_minor <> sb.paid_minor
    OR sb.balance_due_txn_minor <> sb.balance_due_minor
  );

UPDATE supplier_payments sp
SET cash_amount_txn_minor = sp.cash_amount_minor,
    wht_amount_txn_minor = sp.wht_amount_minor,
    total_settled_txn_minor = sp.total_settled_minor,
    unallocated_txn_minor = sp.unallocated_minor
FROM organizations o
WHERE o.id = sp.organization_id
  AND UPPER(sp.currency_code) = UPPER(o.base_currency)
  AND sp.total_settled_txn_minor = 0
  AND sp.total_settled_minor > 0;

UPDATE invoice_unit_slices sl
SET original_txn_minor = sl.original_amount_minor,
    credited_txn_minor = sl.credited_amount_minor,
    paid_txn_minor = sl.paid_amount_minor,
    remaining_txn_minor = sl.remaining_amount_minor
FROM organizations o
WHERE o.id = sl.organization_id
  AND sl.document_type = 'VI'
  AND UPPER(sl.currency_code) = UPPER(o.base_currency)
  AND (
    (sl.original_txn_minor = 0 AND sl.original_amount_minor > 0)
    OR sl.original_txn_minor <> sl.original_amount_minor
    OR sl.credited_txn_minor <> sl.credited_amount_minor
    OR sl.paid_txn_minor <> sl.paid_amount_minor
    OR sl.remaining_txn_minor <> sl.remaining_amount_minor
  );

UPDATE receipt_unit_allocations rua
SET allocated_txn_minor = rua.allocated_amount_minor
WHERE rua.allocated_txn_minor = 0
  AND rua.allocated_amount_minor > 0
  AND rua.settlement_type IN ('SR', 'SC', 'CN_AR', 'CN_AP', 'VC', 'VP');

UPDATE supplier_bill_expense_lines sbel
SET amount_txn_minor = sbel.amount_minor,
    tax_txn_minor = sbel.tax_minor
FROM supplier_bills sb
JOIN organizations o ON o.id = sb.organization_id
WHERE sb.id = sbel.bill_id
  AND UPPER(sb.currency_code) = UPPER(o.base_currency)
  AND sbel.amount_txn_minor = 0
  AND sbel.amount_minor > 0;

ALTER TABLE supplier_bills
  DROP CONSTRAINT IF EXISTS chk_vi_paid_zero_balance,
  ADD CONSTRAINT chk_vi_paid_zero_balance CHECK (
    exchange_rate > 0 AND
    balance_due_minor >= 0 AND
    balance_due_txn_minor >= 0 AND
    (status <> 'paid' OR (balance_due_minor = 0 AND balance_due_txn_minor = 0))
  );

ALTER TABLE invoice_unit_slices
  DROP CONSTRAINT IF EXISTS chk_slice_non_negative,
  ADD CONSTRAINT chk_slice_non_negative CHECK (
    remaining_amount_minor >= 0 AND paid_amount_minor >= 0 AND credited_amount_minor >= 0 AND
    remaining_txn_minor >= 0 AND paid_txn_minor >= 0 AND credited_txn_minor >= 0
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

-- Materialized ID-path category hierarchy backfill, sibling-scoped uniqueness, bounds, and cycle-safe triggers
DROP INDEX IF EXISTS uq_categories_org_name;
DROP INDEX IF EXISTS uq_categories_org_lower_name;

UPDATE categories
SET path = '/' || id::text || '/', depth = 0
WHERE path = '' OR path IS NULL;

DO $$
DECLARE
  rec RECORD;
  suffix INT;
  candidate TEXT;
BEGIN
  FOR rec IN (
    SELECT id, organization_id, parent_id, name,
           ROW_NUMBER() OVER (PARTITION BY organization_id, parent_id, LOWER(name) ORDER BY (status <> 'active'), id) AS rn
    FROM categories
  ) LOOP
    IF rec.rn > 1 THEN
      suffix := rec.rn;
      candidate := LEFT(rec.name, 70) || ' (' || suffix || ')';
      WHILE EXISTS (
        SELECT 1 FROM categories c2
        WHERE c2.organization_id = rec.organization_id
          AND c2.parent_id IS NOT DISTINCT FROM rec.parent_id
          AND c2.id <> rec.id
          AND LOWER(c2.name) = LOWER(candidate)
      ) LOOP
        suffix := suffix + 1;
        candidate := LEFT(rec.name, 70) || ' (' || suffix || ')';
      END LOOP;
      UPDATE categories SET name = candidate WHERE id = rec.id;
    END IF;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_categories_org_parent_lower_name
  ON categories (organization_id, parent_id, LOWER(name)) NULLS NOT DISTINCT;

CREATE INDEX IF NOT EXISTS idx_categories_org_path_prefix
  ON categories (organization_id, path text_pattern_ops);

ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_depth_bounds;
ALTER TABLE categories ADD CONSTRAINT chk_categories_depth_bounds
  CHECK (depth >= 0 AND depth <= 8);

ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_path_format;
ALTER TABLE categories ADD CONSTRAINT chk_categories_path_format
  CHECK (path LIKE '/%/');

ALTER TABLE categories DROP CONSTRAINT IF EXISTS chk_categories_no_self_parent;
ALTER TABLE categories ADD CONSTRAINT chk_categories_no_self_parent
  CHECK (parent_id IS NULL OR parent_id <> id);

CREATE OR REPLACE FUNCTION fn_categories_sync_tree()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_parent_path TEXT;
  v_parent_depth SMALLINT;
  v_subtree_height INT := 0;
  v_new_depth INT;
BEGIN
  IF NEW.id IS NULL THEN
    NEW.id := gen_random_uuid();
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.parent_id IS NOT DISTINCT FROM NEW.parent_id AND NEW.path LIKE '/%/' THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('cat_tree:' || NEW.organization_id::text));

  IF NEW.parent_id IS NULL THEN
    NEW.path := '/' || NEW.id::text || '/';
    NEW.depth := 0;
    RETURN NEW;
  END IF;

  IF NEW.parent_id = NEW.id THEN
    RAISE EXCEPTION 'Category cannot be its own parent' USING ERRCODE = '22023';
  END IF;

  SELECT path, depth INTO v_parent_path, v_parent_depth
  FROM categories
  WHERE id = NEW.parent_id AND organization_id = NEW.organization_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parent category not found in organization' USING ERRCODE = '23503';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.path <> '' AND v_parent_path LIKE OLD.path || '%' THEN
    RAISE EXCEPTION 'Cannot move category into its own descendant' USING ERRCODE = '22023';
  END IF;

  v_new_depth := v_parent_depth + 1;

  IF TG_OP = 'UPDATE' AND OLD.path <> '' THEN
    SELECT COALESCE(MAX(depth) - OLD.depth, 0) INTO v_subtree_height
    FROM categories
    WHERE organization_id = NEW.organization_id
      AND path LIKE OLD.path || '%'
      AND id <> NEW.id;
  END IF;

  IF v_new_depth + v_subtree_height > 8 THEN
    RAISE EXCEPTION 'Category hierarchy cannot exceed maximum depth of 8' USING ERRCODE = '22023';
  END IF;

  NEW.path := v_parent_path || NEW.id::text || '/';
  NEW.depth := v_new_depth::smallint;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_categories_sync_tree ON categories;
CREATE TRIGGER trg_categories_sync_tree
  BEFORE INSERT OR UPDATE OF parent_id ON categories
  FOR EACH ROW
  EXECUTE FUNCTION fn_categories_sync_tree();

CREATE OR REPLACE FUNCTION fn_categories_cascade_descendants()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE categories
  SET
    path = NEW.path || SUBSTRING(path FROM LENGTH(OLD.path) + 1),
    depth = (depth + (NEW.depth - OLD.depth))::smallint
  WHERE organization_id = NEW.organization_id
    AND id <> NEW.id
    AND path LIKE OLD.path || '%';

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_categories_cascade_descendants ON categories;
CREATE TRIGGER trg_categories_cascade_descendants
  AFTER UPDATE OF parent_id ON categories
  FOR EACH ROW
  WHEN (OLD.path IS DISTINCT FROM NEW.path)
  EXECUTE FUNCTION fn_categories_cascade_descendants();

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
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_categories_org_id') THEN
    ALTER TABLE categories ADD CONSTRAINT uq_categories_org_id UNIQUE (organization_id, id);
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
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_categories_org_parent') THEN
    ALTER TABLE categories ADD CONSTRAINT fk_categories_org_parent
      FOREIGN KEY (organization_id, parent_id) REFERENCES categories (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_products_org_category') THEN
    ALTER TABLE products ADD CONSTRAINT fk_products_org_category
      FOREIGN KEY (organization_id, category_id) REFERENCES categories (organization_id, id);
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
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fxr_org_rev_je') THEN
    ALTER TABLE fx_revaluations ADD CONSTRAINT fk_fxr_org_rev_je
      FOREIGN KEY (organization_id, reversal_journal_entry_id) REFERENCES journal_entries (organization_id, id);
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

  -- Manufacturing, assets, projects, and workforce composite unique anchors
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_suppliers_org_id') THEN
    ALTER TABLE suppliers ADD CONSTRAINT uq_suppliers_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_projects_org_id') THEN
    ALTER TABLE projects ADD CONSTRAINT uq_projects_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_boms_org_id') THEN
    ALTER TABLE boms ADD CONSTRAINT uq_boms_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_fixed_assets_org_id') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT uq_fixed_assets_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_employees_org_id') THEN
    ALTER TABLE employees ADD CONSTRAINT uq_employees_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_lc_org_id') THEN
    ALTER TABLE letters_of_credit ADD CONSTRAINT uq_lc_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_recur_org_id') THEN
    ALTER TABLE recurring_templates ADD CONSTRAINT uq_recur_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_icl_org_id') THEN
    ALTER TABLE inventory_cost_layers ADD CONSTRAINT uq_icl_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_sb_org_id') THEN
    ALTER TABLE supplier_bills ADD CONSTRAINT uq_sb_org_id UNIQUE (organization_id, id);
  END IF;

  -- Manufacturing, assets, projects, and workforce composite tenant FKs
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_jl_org_project') THEN
    ALTER TABLE journal_lines ADD CONSTRAINT fk_jl_org_project
      FOREIGN KEY (organization_id, project_id) REFERENCES projects (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_si_org_salesperson') THEN
    ALTER TABLE sales_invoices ADD CONSTRAINT fk_si_org_salesperson
      FOREIGN KEY (organization_id, salesperson_id) REFERENCES employees (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_budgets_org_proj') THEN
    ALTER TABLE budgets ADD CONSTRAINT fk_budgets_org_proj
      FOREIGN KEY (organization_id, project_id) REFERENCES projects (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_projects_org_cust') THEN
    ALTER TABLE projects ADD CONSTRAINT fk_projects_org_cust
      FOREIGN KEY (organization_id, customer_id) REFERENCES customers (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lc_org_unit') THEN
    ALTER TABLE letters_of_credit ADD CONSTRAINT fk_lc_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_asm_org_branch') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT fk_asm_org_branch
      FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fa_org_acq_je') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT fk_fa_org_acq_je
      FOREIGN KEY (organization_id, acquisition_journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fa_org_disp_je') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT fk_fa_org_disp_je
      FOREIGN KEY (organization_id, disposal_journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_comm_org_accr_je') THEN
    ALTER TABLE commission_payouts ADD CONSTRAINT fk_comm_org_accr_je
      FOREIGN KEY (organization_id, accrual_journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_comm_org_pay_je') THEN
    ALTER TABLE commission_payouts ADD CONSTRAINT fk_comm_org_pay_je
      FOREIGN KEY (organization_id, payout_journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_budgets_org_unit') THEN
    ALTER TABLE budgets ADD CONSTRAINT fk_budgets_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fa_org_asset_acct') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT fk_fa_org_asset_acct
      FOREIGN KEY (organization_id, asset_account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fa_org_dep_exp') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT fk_fa_org_dep_exp
      FOREIGN KEY (organization_id, depreciation_expense_account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fa_org_accum_dep') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT fk_fa_org_accum_dep
      FOREIGN KEY (organization_id, accumulated_dep_account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fa_org_unit') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT fk_fa_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fa_org_proj') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT fk_fa_org_proj
      FOREIGN KEY (organization_id, project_id) REFERENCES projects (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fa_org_branch') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT fk_fa_org_branch
      FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fa_org_bill') THEN
    ALTER TABLE fixed_assets ADD CONSTRAINT fk_fa_org_bill
      FOREIGN KEY (organization_id, source_bill_id) REFERENCES supplier_bills (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_deprun_org_asset') THEN
    ALTER TABLE depreciation_runs ADD CONSTRAINT fk_deprun_org_asset
      FOREIGN KEY (organization_id, fixed_asset_id) REFERENCES fixed_assets (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_deprun_org_je') THEN
    ALTER TABLE depreciation_runs ADD CONSTRAINT fk_deprun_org_je
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_boms_org_fg') THEN
    ALTER TABLE boms ADD CONSTRAINT fk_boms_org_fg
      FOREIGN KEY (organization_id, finished_product_id) REFERENCES products (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_asm_org_bom') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT fk_asm_org_bom
      FOREIGN KEY (organization_id, bom_id) REFERENCES boms (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_asm_org_fg') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT fk_asm_org_fg
      FOREIGN KEY (organization_id, finished_product_id) REFERENCES products (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_asm_org_wh') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT fk_asm_org_wh
      FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_asm_org_unit') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT fk_asm_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_asm_org_proj') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT fk_asm_org_proj
      FOREIGN KEY (organization_id, project_id) REFERENCES projects (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_asm_org_lot') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT fk_asm_org_lot
      FOREIGN KEY (organization_id, output_lot_id) REFERENCES stock_lots (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_asm_org_layer') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT fk_asm_org_layer
      FOREIGN KEY (organization_id, output_cost_layer_id) REFERENCES inventory_cost_layers (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_asm_org_je') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT fk_asm_org_je
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lc_org_sup') THEN
    ALTER TABLE letters_of_credit ADD CONSTRAINT fk_lc_org_sup
      FOREIGN KEY (organization_id, supplier_id) REFERENCES suppliers (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lc_org_bank') THEN
    ALTER TABLE letters_of_credit ADD CONSTRAINT fk_lc_org_bank
      FOREIGN KEY (organization_id, bank_account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lc_org_je') THEN
    ALTER TABLE letters_of_credit ADD CONSTRAINT fk_lc_org_je
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lc_org_settle_je') THEN
    ALTER TABLE letters_of_credit ADD CONSTRAINT fk_lc_org_settle_je
      FOREIGN KEY (organization_id, settlement_journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lc_org_bill') THEN
    ALTER TABLE letters_of_credit ADD CONSTRAINT fk_lc_org_bill
      FOREIGN KEY (organization_id, linked_bill_id) REFERENCES supplier_bills (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lnd_org_cr_acct') THEN
    ALTER TABLE landed_costs ADD CONSTRAINT fk_lnd_org_cr_acct
      FOREIGN KEY (organization_id, credit_account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lnd_org_sup') THEN
    ALTER TABLE landed_costs ADD CONSTRAINT fk_lnd_org_sup
      FOREIGN KEY (organization_id, supplier_id) REFERENCES suppliers (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lnd_org_lc') THEN
    ALTER TABLE landed_costs ADD CONSTRAINT fk_lnd_org_lc
      FOREIGN KEY (organization_id, lc_id) REFERENCES letters_of_credit (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lnd_org_je') THEN
    ALTER TABLE landed_costs ADD CONSTRAINT fk_lnd_org_je
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_stgt_org_emp') THEN
    ALTER TABLE sales_targets ADD CONSTRAINT fk_stgt_org_emp
      FOREIGN KEY (organization_id, employee_id) REFERENCES employees (organization_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_comm_org_emp') THEN
    ALTER TABLE commission_payouts ADD CONSTRAINT fk_comm_org_emp
      FOREIGN KEY (organization_id, employee_id) REFERENCES employees (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_comm_org_bank') THEN
    ALTER TABLE commission_payouts ADD CONSTRAINT fk_comm_org_bank
      FOREIGN KEY (organization_id, bank_account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_recrexec_org_tpl') THEN
    ALTER TABLE recurring_executions ADD CONSTRAINT fk_recrexec_org_tpl
      FOREIGN KEY (organization_id, template_id) REFERENCES recurring_templates (organization_id, id) ON DELETE CASCADE;
  END IF;

  -- Manufacturing, assets, projects, and workforce CHECK constraints
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_projects_valid') THEN
    ALTER TABLE projects ADD CONSTRAINT chk_projects_valid
      CHECK (budget_minor >= 0 AND status IN ('active', 'on_hold', 'completed', 'cancelled'));
  END IF;
  ALTER TABLE fixed_assets
    DROP CONSTRAINT IF EXISTS chk_fa_valid,
    ADD CONSTRAINT chk_fa_valid
      CHECK (
        cost_minor > 0 AND salvage_minor >= 0 AND salvage_minor <= cost_minor
        AND useful_life_months > 0 AND opening_accumulated_dep_minor >= 0
        AND accumulated_dep_minor >= opening_accumulated_dep_minor
        AND accumulated_dep_minor <= (cost_minor - salvage_minor)
        AND wdv_rate_bps BETWEEN 0 AND 10000
        AND depreciation_method IN ('slm', 'wdv')
        AND depreciation_start_policy IN ('full_month', 'pro_rata')
        AND (depreciation_method <> 'wdv' OR wdv_rate_bps > 0)
        AND status IN ('active', 'fully_depreciated', 'disposed')
      );
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_deprun_valid') THEN
    ALTER TABLE depreciation_runs ADD CONSTRAINT chk_deprun_valid
      CHECK (depreciation_minor > 0 AND nbv_after_minor >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_boms_valid') THEN
    ALTER TABLE boms ADD CONSTRAINT chk_boms_valid
      CHECK (labor_cost_minor >= 0 AND overhead_cost_minor >= 0 AND expected_wastage_bps >= 0 AND expected_wastage_bps < 10000 AND yield_qty_base > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_asm_valid') THEN
    ALTER TABLE assembly_jobs ADD CONSTRAINT chk_asm_valid
      CHECK (
        qty_produced_base > 0 AND actual_wastage_qty_base >= 0
        AND material_cost_minor >= 0 AND wastage_loss_minor >= 0
        AND labor_cost_minor >= 0 AND overhead_cost_minor >= 0 AND total_cost_minor > 0
        AND total_cost_minor + wastage_loss_minor = material_cost_minor + labor_cost_minor + overhead_cost_minor
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_lc_valid') THEN
    ALTER TABLE letters_of_credit ADD CONSTRAINT chk_lc_valid
      CHECK (
        amount_minor > 0 AND base_amount_minor >= 0 AND margin_deposit_minor >= 0 AND bank_charges_minor >= 0
        AND status IN ('open', 'margin_funded', 'utilized', 'settled', 'cancelled')
        AND (status <> 'settled' OR settlement_journal_entry_id IS NOT NULL)
      );
  END IF;
  ALTER TABLE landed_costs
    DROP CONSTRAINT IF EXISTS chk_lnd_valid,
    ADD CONSTRAINT chk_lnd_valid
      CHECK (
        total_charges_minor > 0 AND capitalized_minor >= 0 AND cogs_catchup_minor >= 0
        AND capitalized_minor + cogs_catchup_minor = total_charges_minor
        AND allocation_method IN ('by_value', 'by_qty', 'exact')
      );
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_emp_comm_bps') THEN
    ALTER TABLE employees ADD CONSTRAINT chk_emp_comm_bps CHECK (commission_rate_bps BETWEEN 0 AND 10000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_stgt_valid') THEN
    ALTER TABLE sales_targets ADD CONSTRAINT chk_stgt_valid
      CHECK (end_date >= start_date AND revenue_target_minor >= 0 AND count_target >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_comm_valid') THEN
    ALTER TABLE commission_payouts ADD CONSTRAINT chk_comm_valid
      CHECK (
        period_end >= period_start AND commission_minor > 0 AND sales_basis_minor >= 0
        AND status IN ('accrued', 'paid') AND (status <> 'paid' OR payout_journal_entry_id IS NOT NULL)
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_recur_valid') THEN
    ALTER TABLE recurring_templates ADD CONSTRAINT chk_recur_valid
      CHECK (
        interval_count > 0 AND lead_days >= 0
        AND (remaining_occurrences IS NULL OR remaining_occurrences >= 0)
        AND pattern IN ('daily', 'weekly', 'monthly', 'ordinal', 'yearly')
        AND status IN ('active', 'paused', 'completed', 'cancelled')
      );
  END IF;
END $$;

-- Manufacturing, assets, projects, and recurring terminal state and immutability triggers
CREATE OR REPLACE FUNCTION guard_terminal_lc() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status IN ('settled', 'cancelled') THEN
    RAISE EXCEPTION 'Terminal Letter of Credit % (%) is immutable', OLD.lc_number, OLD.status;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_terminal_lc ON letters_of_credit;
CREATE TRIGGER trg_terminal_lc
  BEFORE UPDATE OR DELETE ON letters_of_credit
  FOR EACH ROW EXECUTE FUNCTION guard_terminal_lc();

CREATE OR REPLACE FUNCTION guard_terminal_disposed_asset() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status = 'disposed' THEN
    RAISE EXCEPTION 'Disposed fixed asset % is immutable', OLD.asset_code;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_terminal_disposed_asset ON fixed_assets;
CREATE TRIGGER trg_terminal_disposed_asset
  BEFORE UPDATE OR DELETE ON fixed_assets
  FOR EACH ROW EXECUTE FUNCTION guard_terminal_disposed_asset();

CREATE OR REPLACE FUNCTION guard_immutable_depreciation_run() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Depreciation run records are immutable once posted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_depreciation_runs ON depreciation_runs;
CREATE TRIGGER trg_immutable_depreciation_runs
  BEFORE UPDATE OR DELETE ON depreciation_runs
  FOR EACH ROW EXECUTE FUNCTION guard_immutable_depreciation_run();

CREATE UNIQUE INDEX IF NOT EXISTS uq_approvals_pending_entity
  ON approval_requests (organization_id, entity_type, entity_id)
  WHERE status = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS uq_quotation_response
  ON audit_logs (organization_id, entity_id)
  WHERE entity_type = 'sales_quotation_review' AND event_type IN ('accept', 'decline');

CREATE UNIQUE INDEX IF NOT EXISTS uq_document_review_entity
  ON approval_requests (organization_id, entity_type, entity_id)
  WHERE entity_type IN ('sales_order_review', 'sales_quotation_review', 'purchase_order_review');

CREATE OR REPLACE FUNCTION guard_review_decision()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.entity_type IN ('sales_order_review', 'sales_quotation_review', 'purchase_order_review') AND (
    TG_OP = 'DELETE' OR OLD.status <> 'pending' OR NEW.status NOT IN ('approved', 'rejected')
    OR NEW.requested_by IS DISTINCT FROM OLD.requested_by OR NEW.requested_by IS NULL
    OR NEW.decided_by IS NULL OR NEW.decided_by = OLD.requested_by OR NEW.decided_at IS NULL
    OR (NEW.status = 'rejected' AND COALESCE(trim(NEW.notes), '') = '')
    OR NEW.entity_id <> OLD.entity_id OR NEW.entity_type <> OLD.entity_type OR NEW.organization_id <> OLD.organization_id
  ) THEN
    RAISE EXCEPTION 'Expected independent review with decision evidence' USING ERRCODE = '23514';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_review_decision ON approval_requests;
CREATE TRIGGER trg_review_decision BEFORE UPDATE OR DELETE ON approval_requests
FOR EACH ROW EXECUTE FUNCTION guard_review_decision();

CREATE OR REPLACE FUNCTION guard_document_review()
RETURNS TRIGGER AS $$
DECLARE
  kind text;
  decision text;
BEGIN
  IF TG_TABLE_NAME = 'purchase_orders' THEN
    kind := 'purchase_order_review';
  ELSIF OLD.doc_type = 'SO' THEN
    kind := 'sales_order_review';
  ELSE
    kind := 'sales_quotation_review';
  END IF;

  IF OLD.status IN ('review_rejected', 'customer_declined') OR (OLD.status = 'rejected' AND kind <> 'sales_quotation_review') THEN
    RAISE EXCEPTION 'Reviewed rejection is final' USING ERRCODE = '23514';
  END IF;

  IF OLD.status IN ('pending_approval', 'awaiting_acceptance', 'accepted') THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Document under review cannot be deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'pending_approval' THEN
      SELECT status INTO decision FROM approval_requests
        WHERE organization_id = OLD.organization_id AND entity_type = kind AND entity_id = OLD.id;
      IF decision IS NULL OR decision NOT IN ('approved', 'rejected') OR NEW.status <>
          (CASE WHEN kind <> 'sales_quotation_review' THEN decision
               WHEN decision = 'approved' THEN 'awaiting_acceptance' ELSE 'review_rejected' END) THEN
        RAISE EXCEPTION 'Expected a matching document decision' USING ERRCODE = '23514';
      END IF;
    ELSIF (OLD.status = 'awaiting_acceptance' AND NEW.status NOT IN ('accepted', 'customer_declined'))
       OR (OLD.status = 'accepted' AND NEW.status NOT IN ('ordered', 'invoiced')) THEN
      RAISE EXCEPTION 'Invalid quotation review step' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sales_review ON sales_orders;
CREATE TRIGGER trg_sales_review BEFORE UPDATE OF status OR DELETE ON sales_orders
FOR EACH ROW EXECUTE FUNCTION guard_document_review();

DROP TRIGGER IF EXISTS trg_purchase_review ON purchase_orders;
CREATE TRIGGER trg_purchase_review BEFORE UPDATE OF status OR DELETE ON purchase_orders
FOR EACH ROW EXECUTE FUNCTION guard_document_review();

-- 4b. Sales pipeline and integrations composite tenant FKs & CHECK invariants
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_sales_orders_org_id') THEN
    ALTER TABLE sales_orders
      ADD CONSTRAINT uq_sales_orders_org_id UNIQUE (organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_so_org_customer') THEN
    ALTER TABLE sales_orders
      ADD CONSTRAINT fk_so_org_customer
      FOREIGN KEY (organization_id, customer_id) REFERENCES customers(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_so_org_branch') THEN
    ALTER TABLE sales_orders
      ADD CONSTRAINT fk_so_org_branch
      FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_so_org_salesperson') THEN
    ALTER TABLE sales_orders
      ADD CONSTRAINT fk_so_org_salesperson
      FOREIGN KEY (organization_id, salesperson_id) REFERENCES employees(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fulfillment_org_branch') THEN
    ALTER TABLE fulfillment_notes
      ADD CONSTRAINT fk_fulfillment_org_branch
      FOREIGN KEY (organization_id, branch_id) REFERENCES branches(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_si_org_source_order') THEN
    ALTER TABLE sales_invoices
      ADD CONSTRAINT fk_si_org_source_order
      FOREIGN KEY (organization_id, source_order_id) REFERENCES sales_orders(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_sil_credited_qty') THEN
    ALTER TABLE sales_invoice_lines
      ADD CONSTRAINT chk_sil_credited_qty
      CHECK (credited_qty_base >= 0 AND credited_qty_base <= qty_base);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sol_org_order') THEN
    ALTER TABLE sales_order_lines
      ADD CONSTRAINT fk_sol_org_order
      FOREIGN KEY (organization_id, order_id) REFERENCES sales_orders(organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sol_org_product') THEN
    ALTER TABLE sales_order_lines
      ADD CONSTRAINT fk_sol_org_product
      FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sol_org_unit') THEN
    ALTER TABLE sales_order_lines
      ADD CONSTRAINT fk_sol_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fulfillment_org_wh') THEN
    ALTER TABLE fulfillment_notes
      ADD CONSTRAINT fk_fulfillment_org_wh
      FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fulfillment_org_inv') THEN
    ALTER TABLE fulfillment_notes
      ADD CONSTRAINT fk_fulfillment_org_inv
      FOREIGN KEY (organization_id, linked_invoice_id) REFERENCES sales_invoices(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_portal_pay_org_cust') THEN
    ALTER TABLE portal_payment_notifications
      ADD CONSTRAINT fk_portal_pay_org_cust
      FOREIGN KEY (organization_id, customer_id) REFERENCES customers(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_portal_pay_org_inv') THEN
    ALTER TABLE portal_payment_notifications
      ADD CONSTRAINT fk_portal_pay_org_inv
      FOREIGN KEY (organization_id, invoice_id) REFERENCES sales_invoices(organization_id, id);
  END IF;

  /* Backfill legacy SQ approved rows before tightening status CHECK */
  UPDATE sales_orders so
     SET status = CASE
       WHEN EXISTS (
         SELECT 1 FROM sales_invoices si
         WHERE si.organization_id = so.organization_id
           AND si.source_order_id = so.id
           AND si.status <> 'voided'
       ) THEN 'invoiced'
       ELSE 'in_progress'
     END
   WHERE so.doc_type = 'SQ' AND so.status = 'approved';

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_sales_orders_doc_status'
             AND pg_get_constraintdef(oid) NOT LIKE '%customer_declined%') THEN
    ALTER TABLE sales_orders DROP CONSTRAINT chk_sales_orders_doc_status;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_sales_orders_doc_status') THEN
    ALTER TABLE sales_orders
      ADD CONSTRAINT chk_sales_orders_doc_status
      CHECK (
        (doc_type = 'SQ' AND status IN ('pending_approval', 'awaiting_acceptance', 'review_rejected', 'customer_declined', 'accepted', 'in_progress', 'ordered', 'invoiced', 'rejected', 'cancelled'))
        OR (doc_type = 'SO' AND status IN ('pending_approval', 'rejected', 'in_progress', 'approved', 'partially_dispatched', 'dispatched', 'partially_invoiced', 'completed', 'fulfilled', 'cancelled'))
      );
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_sol_valid' AND pg_get_constraintdef(oid) LIKE '%unit_price_minor > 0%'
  ) THEN
    ALTER TABLE sales_order_lines DROP CONSTRAINT chk_sol_valid;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_sol_valid') THEN
    ALTER TABLE sales_order_lines
      ADD CONSTRAINT chk_sol_valid
      CHECK (
        qty_ordered > 0
        AND qty_dispatched >= 0
        AND qty_invoiced >= 0
        AND unit_price_minor >= 0
        AND discount_bps >= 0 AND discount_bps <= 10000
        AND tax_bps >= 0 AND tax_bps <= 10000
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_portal_pay_positive') THEN
    ALTER TABLE portal_payment_notifications
      ADD CONSTRAINT chk_portal_pay_positive
      CHECK (amount_minor > 0);
  END IF;

  /* Price lists, smart settings, and supplier bill expense composite FKs & checks */
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_price_lists_org_id') THEN
    ALTER TABLE price_lists ADD CONSTRAINT uq_price_lists_org_id UNIQUE (organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_price_lists_status') THEN
    ALTER TABLE price_lists ADD CONSTRAINT chk_price_lists_status CHECK (status IN ('active', 'inactive'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pli_org_list') THEN
    ALTER TABLE price_list_items
      ADD CONSTRAINT fk_pli_org_list
      FOREIGN KEY (organization_id, price_list_id) REFERENCES price_lists(organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pli_org_prod') THEN
    ALTER TABLE price_list_items
      ADD CONSTRAINT fk_pli_org_prod
      FOREIGN KEY (organization_id, product_id) REFERENCES products(organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_plc_org_list') THEN
    ALTER TABLE price_list_customers
      ADD CONSTRAINT fk_plc_org_list
      FOREIGN KEY (organization_id, price_list_id) REFERENCES price_lists(organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_plc_org_cust') THEN
    ALTER TABLE price_list_customers
      ADD CONSTRAINT fk_plc_org_cust
      FOREIGN KEY (organization_id, customer_id) REFERENCES customers(organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_si_org_price_list') THEN
    ALTER TABLE sales_invoices
      ADD CONSTRAINT fk_si_org_price_list
      FOREIGN KEY (organization_id, price_list_id) REFERENCES price_lists(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_sil_price_source') THEN
    ALTER TABLE sales_invoice_lines
      ADD CONSTRAINT chk_sil_price_source
      CHECK (price_source IN ('catalog', 'price_list', 'manual'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sbel_org_bill') THEN
    ALTER TABLE supplier_bill_expense_lines
      ADD CONSTRAINT fk_sbel_org_bill
      FOREIGN KEY (organization_id, bill_id) REFERENCES supplier_bills(organization_id, id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sbel_org_acct') THEN
    ALTER TABLE supplier_bill_expense_lines
      ADD CONSTRAINT fk_sbel_org_acct
      FOREIGN KEY (organization_id, account_id) REFERENCES accounts(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sbel_org_unit') THEN
    ALTER TABLE supplier_bill_expense_lines
      ADD CONSTRAINT fk_sbel_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units(organization_id, id);
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pli_non_neg_price') THEN
    ALTER TABLE price_list_items DROP CONSTRAINT chk_pli_non_neg_price;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pli_positive_price') THEN
    ALTER TABLE price_list_items
      ADD CONSTRAINT chk_pli_positive_price CHECK (custom_price_minor > 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_sbel_positive_amount') THEN
    ALTER TABLE supplier_bill_expense_lines
      ADD CONSTRAINT chk_sbel_positive_amount CHECK (amount_minor > 0 AND tax_minor >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sr_org_customer') THEN
    ALTER TABLE sales_receipts
      ADD CONSTRAINT fk_sr_org_customer
      FOREIGN KEY (organization_id, customer_id) REFERENCES customers(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_vp_org_supplier') THEN
    ALTER TABLE supplier_payments
      ADD CONSTRAINT fk_vp_org_supplier
      FOREIGN KEY (organization_id, supplier_id) REFERENCES suppliers(organization_id, id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_lots_non_neg_rem') THEN
    ALTER TABLE stock_lots
      ADD CONSTRAINT chk_stock_lots_non_neg_rem CHECK (qty_remaining_base >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_icl_non_neg_rem') THEN
    ALTER TABLE inventory_cost_layers
      ADD CONSTRAINT chk_icl_non_neg_rem CHECK (qty_remaining_base >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_sol_fulfillment_bounds') THEN
    ALTER TABLE sales_order_lines
      ADD CONSTRAINT chk_sol_fulfillment_bounds
      CHECK (qty_dispatched <= qty_ordered AND qty_invoiced <= qty_ordered);
  END IF;

  -- Feature #7: Remaining composite tenant FKs & stock upper-bound invariants
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_purchase_orders_org_id') THEN
    ALTER TABLE purchase_orders ADD CONSTRAINT uq_purchase_orders_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_lots_org_sup') THEN
    ALTER TABLE stock_lots ADD CONSTRAINT fk_lots_org_sup
      FOREIGN KEY (organization_id, supplier_id) REFERENCES suppliers (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_icl_org_wh') THEN
    ALTER TABLE inventory_cost_layers ADD CONSTRAINT fk_icl_org_wh
      FOREIGN KEY (organization_id, warehouse_id) REFERENCES warehouses (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_icl_org_prod') THEN
    ALTER TABLE inventory_cost_layers ADD CONSTRAINT fk_icl_org_prod
      FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_icl_org_lot') THEN
    ALTER TABLE inventory_cost_layers ADD CONSTRAINT fk_icl_org_lot
      FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lots (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_clc_org_layer') THEN
    ALTER TABLE cost_layer_consumptions ADD CONSTRAINT fk_clc_org_layer
      FOREIGN KEY (organization_id, cost_layer_id) REFERENCES inventory_cost_layers (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_clc_org_sil') THEN
    ALTER TABLE cost_layer_consumptions ADD CONSTRAINT fk_clc_org_sil
      FOREIGN KEY (organization_id, invoice_line_id) REFERENCES sales_invoice_lines (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_clc_org_je') THEN
    ALTER TABLE cost_layer_consumptions ADD CONSTRAINT fk_clc_org_je
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sb_org_sup') THEN
    ALTER TABLE supplier_bills ADD CONSTRAINT fk_sb_org_sup
      FOREIGN KEY (organization_id, supplier_id) REFERENCES suppliers (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sb_org_branch') THEN
    ALTER TABLE supplier_bills ADD CONSTRAINT fk_sb_org_branch
      FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sb_org_je') THEN
    ALTER TABLE supplier_bills ADD CONSTRAINT fk_sb_org_je
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_po_org_sup') THEN
    ALTER TABLE purchase_orders ADD CONSTRAINT fk_po_org_sup
      FOREIGN KEY (organization_id, supplier_id) REFERENCES suppliers (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_po_org_branch') THEN
    ALTER TABLE purchase_orders ADD CONSTRAINT fk_po_org_branch
      FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pol_org_po') THEN
    ALTER TABLE purchase_order_lines ADD CONSTRAINT fk_pol_org_po
      FOREIGN KEY (organization_id, purchase_order_id) REFERENCES purchase_orders (organization_id, id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pol_org_prod') THEN
    ALTER TABLE purchase_order_lines ADD CONSTRAINT fk_pol_org_prod
      FOREIGN KEY (organization_id, product_id) REFERENCES products (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sr_org_branch') THEN
    ALTER TABLE sales_receipts ADD CONSTRAINT fk_sr_org_branch
      FOREIGN KEY (organization_id, branch_id) REFERENCES branches (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sr_org_bank') THEN
    ALTER TABLE sales_receipts ADD CONSTRAINT fk_sr_org_bank
      FOREIGN KEY (organization_id, bank_account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sr_org_je') THEN
    ALTER TABLE sales_receipts ADD CONSTRAINT fk_sr_org_je
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_vp_org_bank') THEN
    ALTER TABLE supplier_payments ADD CONSTRAINT fk_vp_org_bank
      FOREIGN KEY (organization_id, bank_account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_vp_org_je') THEN
    ALTER TABLE supplier_payments ADD CONSTRAINT fk_vp_org_je
      FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_stock_lots_rem_le_rec') THEN
    ALTER TABLE stock_lots ADD CONSTRAINT chk_stock_lots_rem_le_rec CHECK (qty_remaining_base <= qty_received_base);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_icl_rem_le_in') THEN
    ALTER TABLE inventory_cost_layers ADD CONSTRAINT chk_icl_rem_le_in CHECK (qty_remaining_base <= qty_in_base);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_docseq_org_branchless
  ON document_sequences (organization_id, fiscal_year, doc_type)
  WHERE branch_id IS NULL;

-- Strict FORCE RLS on organizations and users scoped to configured app/auth roles
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_org ON organizations;

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS users_tenant_members_read ON users;
DROP POLICY IF EXISTS users_auth_full ON users;

DO $$
DECLARE
  app_role TEXT := COALESCE(NULLIF(current_setting('app.bootstrap_app_role', true), ''), 'tezaccount_app');
  auth_role TEXT := COALESCE(NULLIF(current_setting('app.bootstrap_auth_role', true), ''), 'tezaccount_auth');
BEGIN
  EXECUTE format(
    'CREATE POLICY tenant_isolation_org ON organizations FOR ALL TO %I USING (id = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid) WITH CHECK (id = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid)',
    app_role
  );
  EXECUTE format(
    'CREATE POLICY users_tenant_members_read ON users FOR SELECT TO %I USING (id IN (SELECT user_id FROM org_member_policies WHERE organization_id = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid))',
    app_role
  );
  EXECUTE format(
    'CREATE POLICY users_auth_full ON users FOR ALL TO %I USING (true) WITH CHECK (true)',
    auth_role
  );
END $$;

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are immutable and cannot be updated or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

CREATE INDEX IF NOT EXISTS idx_customers_live_khata_token
  ON customers (live_khata_token)
  WHERE live_khata_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_je_org_status_date
  ON journal_entries (organization_id, status, entry_date);

CREATE INDEX IF NOT EXISTS idx_jl_org_entry
  ON journal_lines (organization_id, journal_entry_id);

CREATE INDEX IF NOT EXISTS idx_jl_org_entry_cov
  ON journal_lines (organization_id, journal_entry_id)
  INCLUDE (account_id, debit_base_minor, credit_base_minor, business_unit_id, project_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_si_direct_order
  ON sales_invoices (organization_id, source_order_id)
  WHERE source_order_id IS NOT NULL AND source_dispatch_id IS NULL AND status <> 'voided';

CREATE UNIQUE INDEX IF NOT EXISTS uq_fulfillment_order_invoice
  ON fulfillment_notes (organization_id, id, source_order_id, linked_invoice_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_si_order_dispatch') THEN
    ALTER TABLE sales_invoices ADD CONSTRAINT fk_si_order_dispatch
      FOREIGN KEY (organization_id, source_dispatch_id, source_order_id, id)
      REFERENCES fulfillment_notes (organization_id, id, source_order_id, linked_invoice_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_si_order_dispatch') THEN
    ALTER TABLE sales_invoices ADD CONSTRAINT chk_si_order_dispatch
      CHECK (source_dispatch_id IS NULL OR (source_order_id IS NOT NULL AND doc_type = 'SI'));
  END IF;
END $$;

DROP INDEX IF EXISTS uq_si_active_source_order;

CREATE INDEX IF NOT EXISTS idx_si_org_doc_status
  ON sales_invoices (organization_id, doc_type, status);

CREATE INDEX IF NOT EXISTS idx_vi_org_doc_status
  ON supplier_bills (organization_id, doc_type, status);

CREATE INDEX IF NOT EXISTS idx_sil_org_invoice
  ON sales_invoice_lines (organization_id, invoice_id);

CREATE INDEX IF NOT EXISTS idx_sr_org_cust_date
  ON sales_receipts (organization_id, customer_id, receipt_date);

CREATE INDEX IF NOT EXISTS idx_products_org_status_name
  ON products (organization_id, status, name, id);

CREATE INDEX IF NOT EXISTS idx_products_org_status_price
  ON products (organization_id, status, sale_price_minor, id);

CREATE INDEX IF NOT EXISTS idx_si_org_date_id
  ON sales_invoices (organization_id, invoice_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_sr_org_date_id
  ON sales_receipts (organization_id, receipt_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_po_org_date_id
  ON purchase_orders (organization_id, order_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_vi_org_date_id
  ON supplier_bills (organization_id, bill_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_vp_org_date_id
  ON supplier_payments (organization_id, payment_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_clc_org_inv_line
  ON cost_layer_consumptions (organization_id, invoice_line_id)
  WHERE invoice_line_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_stock_lots_org_active
  ON stock_lots (organization_id, warehouse_id, product_id)
  WHERE qty_remaining_base > 0;

CREATE INDEX IF NOT EXISTS idx_cost_layers_org_active
  ON inventory_cost_layers (organization_id, warehouse_id, product_id)
  WHERE qty_remaining_base > 0;

CREATE INDEX IF NOT EXISTS idx_jl_org_party
  ON journal_lines (organization_id, party_type, party_id)
  WHERE party_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_jl_org_account_cov
  ON journal_lines (organization_id, account_id)
  INCLUDE (journal_entry_id, debit_base_minor, credit_base_minor);

CREATE INDEX IF NOT EXISTS idx_inv_slices_org_doc
  ON invoice_unit_slices (organization_id, document_type, document_id);

CREATE INDEX IF NOT EXISTS idx_rcp_alloc_org_type
  ON receipt_unit_allocations (organization_id, settlement_type, settlement_id);

CREATE INDEX IF NOT EXISTS idx_rcp_alloc_org_document
  ON receipt_unit_allocations (organization_id, document_id, settlement_type);

CREATE INDEX IF NOT EXISTS idx_audit_org_entity
  ON audit_logs (organization_id, entity_id, entity_type, event_type);

CREATE INDEX IF NOT EXISTS idx_cost_layers_org_source
  ON inventory_cost_layers (organization_id, source_id, source_type);

CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS search_text TEXT GENERATED ALWAYS AS (
    LOWER(COALESCE(code, '') || ' ' || COALESCE(name, '') || ' ' || COALESCE(sku, '') || ' ' || COALESCE(barcode, ''))
  ) STORED;

ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS search_text TEXT GENERATED ALWAYS AS (
    LOWER(COALESCE(account_number, '') || ' ' || COALESCE(business_name, '') || ' ' || COALESCE(phone, ''))
  ) STORED;

ALTER TABLE suppliers
  ADD COLUMN IF NOT EXISTS search_text TEXT GENERATED ALWAYS AS (
    LOWER(COALESCE(account_number, '') || ' ' || COALESCE(business_name, '') || ' ' || COALESCE(phone, ''))
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_products_search_trgm
  ON products USING gin (search_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_customers_search_trgm
  ON customers USING gin (search_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_suppliers_search_trgm
  ON suppliers USING gin (search_text gin_trgm_ops);

-- 4b. Epoch-fenced closed-month GL snapshot tables, FKs, grants, and past-month invalidation trigger
CREATE TABLE IF NOT EXISTS account_month_epochs (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  year_month TEXT NOT NULL,
  epoch BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, year_month)
);

CREATE TABLE IF NOT EXISTS account_month_snapshot_manifests (
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  year_month TEXT NOT NULL,
  built_epoch BIGINT NOT NULL,
  row_count INT NOT NULL DEFAULT 0,
  built_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (organization_id, year_month)
);

CREATE TABLE IF NOT EXISTS account_monthly_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  year_month TEXT NOT NULL,
  account_id UUID NOT NULL REFERENCES accounts(id),
  business_unit_id UUID,
  project_id UUID,
  debit_base_minor BIGINT NOT NULL,
  credit_base_minor BIGINT NOT NULL,
  line_count INT NOT NULL,
  built_epoch BIGINT NOT NULL,
  CONSTRAINT uq_ams_org_month_dims UNIQUE NULLS NOT DISTINCT (organization_id, year_month, account_id, business_unit_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_ams_org_month
  ON account_monthly_snapshots (organization_id, year_month);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_ame_year_month_fmt') THEN
    ALTER TABLE account_month_epochs ADD CONSTRAINT chk_ame_year_month_fmt CHECK (year_month ~ '^[0-9]{4}-[0-9]{2}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_amsm_year_month_fmt') THEN
    ALTER TABLE account_month_snapshot_manifests ADD CONSTRAINT chk_amsm_year_month_fmt CHECK (year_month ~ '^[0-9]{4}-[0-9]{2}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_ams_year_month_fmt') THEN
    ALTER TABLE account_monthly_snapshots ADD CONSTRAINT chk_ams_year_month_fmt CHECK (year_month ~ '^[0-9]{4}-[0-9]{2}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_projects_org_id') THEN
    ALTER TABLE projects ADD CONSTRAINT uq_projects_org_id UNIQUE (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ams_org_account') THEN
    ALTER TABLE account_monthly_snapshots ADD CONSTRAINT fk_ams_org_account
      FOREIGN KEY (organization_id, account_id) REFERENCES accounts (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ams_org_unit') THEN
    ALTER TABLE account_monthly_snapshots ADD CONSTRAINT fk_ams_org_unit
      FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units (organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ams_org_project') THEN
    ALTER TABLE account_monthly_snapshots ADD CONSTRAINT fk_ams_org_project
      FOREIGN KEY (organization_id, project_id) REFERENCES projects (organization_id, id);
  END IF;
END $$;

DO $$
DECLARE
  app_role TEXT := COALESCE(NULLIF(current_setting('app.bootstrap_app_role', true), ''), 'tezaccount_app');
BEGIN
  EXECUTE format(
    'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE account_month_epochs, account_month_snapshot_manifests, account_monthly_snapshots TO %I',
    app_role
  );
END $$;

-- Bump month epoch ONLY for past months (< current UTC month) so hot current-month checkouts never contend on epoch rows
CREATE OR REPLACE FUNCTION bump_account_month_epoch()
RETURNS TRIGGER AS $$
DECLARE
  ym TEXT := LEFT(NEW.entry_date, 7);
BEGIN
  IF ym < TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM') THEN
    INSERT INTO account_month_epochs (organization_id, year_month, epoch, updated_at)
    VALUES (NEW.organization_id, ym, 1, NOW())
    ON CONFLICT (organization_id, year_month)
    DO UPDATE SET epoch = account_month_epochs.epoch + 1, updated_at = NOW();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_bump_account_month_epoch ON journal_entries;
CREATE TRIGGER trg_bump_account_month_epoch
AFTER UPDATE OF status ON journal_entries
FOR EACH ROW
WHEN (NEW.status IN ('posted', 'reversed') AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION bump_account_month_epoch();

CREATE UNIQUE INDEX IF NOT EXISTS uq_fulfillment_org_id ON fulfillment_notes (organization_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pol_org_id ON purchase_order_lines (organization_id, id);
CREATE INDEX IF NOT EXISTS idx_grn_order ON fulfillment_notes (organization_id, source_order_id) WHERE doc_type = 'GRN';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_grl_org_note') THEN
    ALTER TABLE goods_receipt_lines
      ADD CONSTRAINT fk_grl_org_note FOREIGN KEY (organization_id, receipt_id) REFERENCES fulfillment_notes(organization_id, id),
      ADD CONSTRAINT fk_grl_org_line FOREIGN KEY (organization_id, order_line_id) REFERENCES purchase_order_lines(organization_id, id),
      ADD CONSTRAINT fk_grl_org_lot FOREIGN KEY (organization_id, lot_id) REFERENCES stock_lots(organization_id, id),
      ADD CONSTRAINT fk_grl_org_journal FOREIGN KEY (organization_id, journal_entry_id) REFERENCES journal_entries(organization_id, id),
      ADD CONSTRAINT fk_grl_org_unit FOREIGN KEY (organization_id, business_unit_id) REFERENCES business_units(organization_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_pba_org_bill') THEN
    ALTER TABLE purchase_bill_allocations
      ADD CONSTRAINT fk_pba_org_bill FOREIGN KEY (organization_id, bill_id) REFERENCES supplier_bills(organization_id, id),
      ADD CONSTRAINT fk_pba_org_order_line FOREIGN KEY (organization_id, order_line_id) REFERENCES purchase_order_lines(organization_id, id),
      ADD CONSTRAINT fk_pba_org_receipt_line FOREIGN KEY (organization_id, receipt_line_id, order_line_id)
        REFERENCES goods_receipt_lines(organization_id, id, order_line_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_grl_amounts') THEN
    ALTER TABLE goods_receipt_lines ADD CONSTRAINT chk_grl_amounts CHECK (qty_base > 0 AND amount_minor > 0 AND amount_txn_minor > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pba_amounts') THEN
    ALTER TABLE purchase_bill_allocations ADD CONSTRAINT chk_pba_amounts CHECK (
      qty_base > 0 AND (receipt_line_id IS NULL OR (COALESCE(amount_minor,0) > 0 AND COALESCE(amount_txn_minor,0) > 0))
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_grn_document') THEN
    ALTER TABLE fulfillment_notes ADD CONSTRAINT chk_grn_document CHECK (doc_type <> 'GRN' OR
      (party_type = 'supplier' AND source_order_id IS NOT NULL AND warehouse_id IS NOT NULL AND status IN ('received', 'voided'))) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pol_quantities') THEN
    ALTER TABLE purchase_order_lines ADD CONSTRAINT chk_pol_quantities CHECK (
      qty_ordered_base > 0 AND qty_received_base >= qty_billed_base AND qty_billed_base >= 0
    ) NOT VALID;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION guard_goods_receipt() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status <> 'received' OR NEW.status <> 'voided'
      OR (to_jsonb(NEW) - 'status') <> (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'A posted Goods Receipt Note can only be voided once';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_goods_receipt ON fulfillment_notes;
CREATE TRIGGER trg_goods_receipt BEFORE UPDATE OR DELETE ON fulfillment_notes
FOR EACH ROW WHEN (OLD.doc_type = 'GRN') EXECUTE FUNCTION guard_goods_receipt();


-- 5. Multi-tenant STRICT RLS (ENABLE + FORCE) on all tenant-scoped tables
DO $$
DECLARE
  app_role TEXT := COALESCE(NULLIF(current_setting('app.bootstrap_app_role', true), ''), 'tezaccount_app');
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'org_subscriptions', 'org_addons',
    'branches', 'roles', 'role_permissions', 'org_member_policies', 'api_keys',
    'account_sections', 'accounts', 'document_sequences', 'journal_entries', 'journal_lines',
    'account_month_epochs', 'account_month_snapshot_manifests', 'account_monthly_snapshots',
    'business_units', 'invoice_unit_slices', 'receipt_unit_allocations', 'inter_unit_clearing_entries',
    'employees', 'sales_targets', 'customers', 'suppliers',
    'warehouses', 'categories', 'uoms', 'products', 'product_uoms',
    'stock_lots', 'inventory_cost_layers', 'cost_layer_consumptions',
    'sales_orders', 'sales_order_lines', 'sales_invoices', 'sales_invoice_lines', 'sales_receipts',
    'purchase_orders', 'purchase_order_lines', 'supplier_bills', 'supplier_payments',
    'goods_receipt_lines', 'purchase_bill_allocations',
    'post_dated_cheques', 'cheque_books', 'bank_reconciliations',
    'claims', 'tax_regions', 'tax_rates', 'approval_requests', 'audit_logs',
    'attachments', 'tasks', 'recurring_templates', 'idempotency_keys', 'document_drafts',
    'stock_transfers', 'exchange_rates', 'fx_revaluations', 'fiscal_outbox_events',
    'projects', 'budgets', 'fixed_assets', 'boms', 'letters_of_credit', 'landed_costs',
    'assembly_jobs', 'depreciation_runs', 'commission_payouts', 'recurring_executions',
    'fulfillment_notes', 'integration_configs', 'outbound_messages', 'import_batches',
    'portal_payment_notifications',
    'price_lists', 'price_list_items', 'price_list_customers',
    'org_smart_settings', 'supplier_bill_expense_lines'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I FOR ALL TO %I USING (organization_id = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid) WITH CHECK (organization_id = NULLIF(current_setting(''app.current_org_id'', true), '''')::uuid)',
      tbl,
      app_role
    );
  END LOOP;
END $$;

ALTER TABLE stock_lots DROP CONSTRAINT IF EXISTS chk_serial_unit;
ALTER TABLE stock_lots ADD CONSTRAINT chk_serial_unit CHECK (
  serial_number IS NULL OR
  (length(btrim(serial_number)) > 0 AND qty_received_base = 1 AND qty_remaining_base IN (0, 1))
);
