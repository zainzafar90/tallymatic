-- Run on a restored copy as tezaccount_app with psql -v organization_id=<uuid>.
\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '60s';
SELECT set_config('app.current_org_id', :'organization_id'::uuid::text, true) AS scope \gset

-- Review each candidate against the cutover source before classifying ambiguous documents.
WITH docs AS (
  SELECT s.organization_id, s.id, s.doc_type, s.invoice_number AS number, s.reference,
         to_jsonb(s)->>'origin' AS origin, s.status, s.journal_entry_id, s.total_minor,
         EXISTS (
           SELECT 1 FROM sales_invoice_lines l
           JOIN products p ON (p.organization_id, p.id) = (l.organization_id, l.product_id)
           WHERE (l.organization_id, l.invoice_id) = (s.organization_id, s.id)
             AND p.name ILIKE 'Opening Balance B/F%'
         ) AS placeholder
    FROM sales_invoices s
   WHERE s.organization_id = :'scope' AND s.doc_type = 'SI'
  UNION ALL
  SELECT b.organization_id, b.id, b.doc_type, b.bill_number, to_jsonb(b)->>'reference',
         to_jsonb(b)->>'origin', b.status, b.journal_entry_id, b.total_minor, false
    FROM supplier_bills b
   WHERE b.organization_id = :'scope' AND b.doc_type = 'VI'
), candidates AS (
  SELECT d.*, j.voucher_type, j.voucher_no, j.source_entity_type
    FROM docs d
    LEFT JOIN journal_entries j ON (j.organization_id, j.id) = (d.organization_id, d.journal_entry_id)
   WHERE d.placeholder OR d.origin = 'opening_balance' OR d.number ILIKE 'OB-%'
      OR d.reference ILIKE 'OB-%' OR d.reference ILIKE 'OPENING-BALANCE'
      OR j.voucher_no ILIKE 'OB-%' OR j.source_entity_type = 'opening_balance'
      OR j.memo ILIKE 'Customer Opening Balance%' OR j.memo ILIKE 'Supplier Opening Balance%'
)
SELECT c.doc_type, c.number, c.origin, c.status, c.total_minor, c.voucher_type, c.voucher_no, c.source_entity_type,
       c.placeholder, legs.debit_legs, legs.credit_legs, legs.stock_or_cogs_hits,
       (SELECT COUNT(*) FROM cost_layer_consumptions x
         WHERE (x.organization_id, x.journal_entry_id) = (c.organization_id, c.journal_entry_id)) AS consumptions,
       (SELECT COUNT(*) FROM stock_lots l
         WHERE (l.organization_id, l.source_doc_id) = (c.organization_id, c.id)) AS stock_lots,
       (SELECT COUNT(*) FROM fiscal_outbox_events e
         WHERE (e.organization_id, e.invoice_id) = (c.organization_id, c.id)) AS fiscal_events
  FROM candidates c
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_array(a.code, l.debit_base_minor) ORDER BY l.line_no)
             FILTER (WHERE l.debit_base_minor > 0) AS debit_legs,
           jsonb_agg(jsonb_build_array(a.code, l.credit_base_minor) ORDER BY l.line_no)
             FILTER (WHERE l.credit_base_minor > 0) AS credit_legs,
           COUNT(*) FILTER (WHERE a.code IN ('230101','230102','510205')) AS stock_or_cogs_hits
      FROM journal_lines l JOIN accounts a ON (a.organization_id, a.id) = (l.organization_id, l.account_id)
     WHERE (l.organization_id, l.journal_entry_id) = (c.organization_id, c.journal_entry_id)
  ) legs ON true
 ORDER BY c.doc_type, c.number;

SELECT name, to_jsonb(c)->>'parent_id' AS parent_id, status
  FROM categories c WHERE organization_id = :'scope' ORDER BY lower(name), id;

SELECT kind, status, COUNT(*) AS records
  FROM (
    SELECT 'business_units' AS kind, status FROM business_units WHERE organization_id = :'scope'
    UNION ALL SELECT 'categories', status FROM categories WHERE organization_id = :'scope'
    UNION ALL SELECT 'customers', status FROM customers WHERE organization_id = :'scope'
    UNION ALL SELECT 'suppliers', status FROM suppliers WHERE organization_id = :'scope'
    UNION ALL SELECT 'products', status FROM products WHERE organization_id = :'scope'
    UNION ALL SELECT 'accounts', status FROM accounts WHERE organization_id = :'scope'
  ) masters
 GROUP BY kind, status ORDER BY kind, status;
ROLLBACK;
