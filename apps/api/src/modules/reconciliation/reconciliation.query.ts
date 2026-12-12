import { sql } from 'drizzle-orm';
import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export const checks = ['journals', 'receivables', 'payables', 'slices', 'stock', 'quarantine'] as const;

type Mismatches = Record<typeof checks[number], boolean> & { unresolvedCredits: number };

export async function reconcileOrganization(db: TezAccountDb, org: string): Promise<Mismatches> {
  return withTenantTx(db, org, async tx => {
    const { rows } = await tx.execute<Mismatches>(sql`
      WITH posted AS (
        SELECT e.id, e.voucher_type, e.status, e.source_entity_type, l.party_id, upper(l.currency_code) AS currency, a.code,
               l.debit_base_minor AS dr, l.credit_base_minor AS cr,
               l.debit_txn_minor AS txn_dr, l.credit_txn_minor AS txn_cr
        FROM journal_entries e
        LEFT JOIN journal_lines l ON l.organization_id = e.organization_id AND l.journal_entry_id = e.id
        LEFT JOIN accounts a ON a.organization_id = e.organization_id AND a.id = l.account_id
        WHERE e.organization_id = ${org} AND e.status IN ('posted', 'reversed')
      ), controls AS (
        SELECT code, party_id, currency, sum(dr) - sum(cr) AS base, sum(txn_dr) - sum(txn_cr) AS txn
        FROM posted
        WHERE voucher_type <> 'FXR'
          AND code IN (${NOMINAL_CODES.DEBTORS}, ${NOMINAL_CODES.CUSTOMER_ADVANCE},
                       ${NOMINAL_CODES.TRADE_CREDITORS}, ${NOMINAL_CODES.STOCK}, ${NOMINAL_CODES.QUARANTINE_STOCK})
        GROUP BY code, party_id, currency
      ), invoices AS (
        SELECT id, branch_id, doc_type, customer_id, balance_due_minor, total_minor, credited_minor, status, reference, invoice_number
        FROM sales_invoices WHERE organization_id = ${org} AND status NOT IN ('draft', 'pending_approval', 'voided')
      ), bills AS (
        SELECT id, doc_type, supplier_id, balance_due_minor, balance_due_txn_minor, status, upper(currency_code) AS currency
        FROM supplier_bills WHERE organization_id = ${org} AND status IN ('approved', 'partially_paid', 'paid')
      ), credit_history AS (
        SELECT entity_id,
          max((diff_json->>'appliedToInvoice')::numeric) FILTER (
            WHERE event_type = 'post' AND diff_json->>'appliedToInvoice' ~ '^[0-9]+$'
          ) AS applied,
          sum((diff_json->>'amountMinor')::numeric) FILTER (WHERE event_type = 'refund') AS refunded,
          sum((diff_json->>'appliedMinor')::numeric) FILTER (WHERE event_type = 'update') AS offset_amount,
          bool_or(event_type = 'post' AND diff_json ? 'sourceLines') AS traced
        FROM audit_logs
        WHERE organization_id = ${org} AND entity_type = 'sales_credit'
        GROUP BY entity_id
      ), credits AS (
        SELECT c.customer_id, c.total_minor, c.credited_minor, coalesce(h.refunded, 0) AS refunded,
               h.applied + coalesce(h.refunded, 0) + coalesce(h.offset_amount, 0) AS recorded,
               h.traced, h.applied IS NULL AND i.id IS NULL AS unresolved,
               coalesce(nullif(c.credited_minor, 0), h.applied, least(c.total_minor, coalesce(i.credited_minor, 0))) AS consumed
        FROM invoices c LEFT JOIN credit_history h ON c.id = h.entity_id
        LEFT JOIN invoices i ON h.applied IS NULL AND i.doc_type = 'SI' AND i.customer_id = c.customer_id
          AND i.invoice_number = c.reference AND i.branch_id IS NOT DISTINCT FROM c.branch_id
        WHERE c.doc_type = 'SC'
      ), customer_deltas AS (
        SELECT party_id, base AS difference, 0 AS unattributed, 0 AS used
        FROM controls WHERE code IN (${NOMINAL_CODES.DEBTORS}, ${NOMINAL_CODES.CUSTOMER_ADVANCE})
        UNION ALL
        SELECT customer_id, -balance_due_minor, 0, credited_minor FROM invoices WHERE doc_type = 'SI'
        UNION ALL
        SELECT customer_id, total_minor - consumed, CASE WHEN unresolved THEN total_minor - consumed ELSE 0 END,
               refunded - consumed FROM credits
        UNION ALL
        SELECT customer_id, unallocated_minor, 0, 0 FROM sales_receipts WHERE organization_id = ${org} AND status = 'posted'
        UNION ALL
        SELECT customer_id, coalesce(customer_credit_leftover_minor, 0), 0, -approved_amount_minor FROM claims
        WHERE organization_id = ${org} AND direction = 'customer_claim' AND claim_status <> 'rejected'
        UNION ALL
        SELECT party_id, 0, 0, dr - cr FROM posted
        WHERE voucher_type = 'RSR' AND status = 'posted' AND source_entity_type = 'sales_refund' AND code = ${NOMINAL_CODES.DEBTORS}
      ), supplier_deltas AS (
        SELECT party_id, currency, base, txn FROM controls WHERE code = ${NOMINAL_CODES.TRADE_CREDITORS}
        UNION ALL
        SELECT supplier_id, currency, balance_due_minor, balance_due_txn_minor FROM bills WHERE doc_type = 'VI'
        UNION ALL
        SELECT supplier_id, currency, -balance_due_minor, -balance_due_txn_minor FROM bills WHERE doc_type = 'VC'
        UNION ALL
        SELECT supplier_id, upper(currency_code), -unallocated_minor, -unallocated_txn_minor
        FROM supplier_payments WHERE organization_id = ${org} AND status = 'posted'
        UNION ALL
        SELECT supplier_id, upper(currency_code), -base_amount_minor, -amount_minor
        FROM letters_of_credit WHERE organization_id = ${org} AND linked_bill_id IS NULL AND status IN ('utilized', 'settled')
      ), documents AS (
        SELECT id, doc_type, status, balance_due_minor AS base, 0 AS txn FROM invoices WHERE doc_type = 'SI'
        UNION ALL
        SELECT id, doc_type, status, balance_due_minor, balance_due_txn_minor FROM bills WHERE doc_type = 'VI'
      ), slices AS (
        SELECT document_id, document_type, sum(remaining_amount_minor) AS base, sum(remaining_txn_minor) AS txn
        FROM invoice_unit_slices WHERE organization_id = ${org} GROUP BY document_id, document_type
      ), layers AS (
        SELECT warehouse_id, product_id, lot_id, sum(qty_remaining_base) AS qty,
               sum(coalesce(remaining_cost_minor, round(qty_remaining_base * (unit_cost_minor::numeric + landed_cost_per_unit_minor)))) AS cost
        FROM inventory_cost_layers WHERE organization_id = ${org} GROUP BY warehouse_id, product_id, lot_id
      ), inventory AS (
        SELECT w.warehouse_type = 'quarantine_claim' AS quarantine, l.cost,
               coalesce(l.qty, 0) <> s.qty_remaining_base AS quantity_mismatch
        FROM layers l FULL JOIN (
          SELECT id AS lot_id, warehouse_id, product_id, qty_remaining_base FROM stock_lots WHERE organization_id = ${org}
        ) s USING (warehouse_id, product_id, lot_id)
        JOIN warehouses w ON w.id = coalesce(l.warehouse_id, s.warehouse_id) AND w.organization_id = ${org}
      ), dispatched AS (
        SELECT coalesce(sum(c.total_cost_minor), 0) AS cost
        FROM cost_layer_consumptions c
        JOIN fulfillment_notes n ON n.id = c.consumer_id AND n.organization_id = c.organization_id
        WHERE c.organization_id = ${org} AND c.consumer_type = 'GDN' AND n.doc_type = 'GDN'
          AND n.status = 'dispatched' AND n.linked_invoice_id IS NULL AND c.invoice_line_id IS NULL AND c.journal_entry_id IS NULL
      )
      SELECT EXISTS (
        SELECT 1 FROM posted GROUP BY id, voucher_type
        HAVING count(code) < 2 OR sum(dr) <= 0 OR sum(dr) <> sum(cr)
          OR (voucher_type <> 'FXR' AND count(DISTINCT currency) = 1
              AND NOT bool_or(txn_dr = 0 AND txn_cr = 0) AND sum(txn_dr) <> sum(txn_cr))
      ) AS journals,
      (SELECT count(*)::integer FROM credits WHERE unresolved) AS "unresolvedCredits",
      EXISTS (
        SELECT 1 FROM customer_deltas GROUP BY party_id
        HAVING sum(difference) <> sum(used) OR sum(used) NOT BETWEEN 0 AND sum(unattributed)
      ) OR EXISTS (
        SELECT 1 FROM credits WHERE consumed > total_minor OR (traced AND credited_minor IS DISTINCT FROM recorded)
      ) AS receivables,
      EXISTS (
        SELECT 1 FROM supplier_deltas GROUP BY GROUPING SETS ((party_id), (party_id, currency))
        HAVING (grouping(currency) = 1 AND sum(base) <> 0)
            OR (currency <> upper(o.base_currency) AND sum(txn) <> 0)
      ) AS payables,
      EXISTS (
        SELECT 1 FROM documents d LEFT JOIN slices s ON s.document_id = d.id AND s.document_type = d.doc_type
        WHERE (d.status = 'paid') <> (d.base = 0 AND d.txn = 0)
           OR s.base <> d.base OR (d.doc_type = 'VI' AND s.txn <> d.txn)
      ) AS slices,
      (SELECT coalesce(sum(base), 0) FROM controls WHERE code = ${NOMINAL_CODES.STOCK})
        <> (SELECT coalesce(sum(cost), 0) FROM inventory WHERE NOT quarantine) + (SELECT cost FROM dispatched)
        OR EXISTS (SELECT 1 FROM inventory WHERE NOT quarantine AND quantity_mismatch) AS stock,
      (SELECT coalesce(sum(base), 0) FROM controls WHERE code = ${NOMINAL_CODES.QUARANTINE_STOCK})
        <> (SELECT coalesce(sum(cost), 0) FROM inventory WHERE quarantine)
        OR EXISTS (SELECT 1 FROM inventory WHERE quarantine AND quantity_mismatch) AS quarantine
      FROM organizations o WHERE o.id = ${org}
    `);

    if (!rows[0]) {
      throw new Error('Organization unavailable for reconciliation');
    }

    return rows[0];
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
