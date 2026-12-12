import { sql } from 'drizzle-orm';

export const postedSaleStatuses = ['approved', 'partially_fulfilled', 'fulfilled', 'partially_paid', 'paid'] as const;

/* Prefer recorded line provenance over legacy references. */
export const creditedInvoiceId = sql<string | null>`case when sales_invoices.doc_type = 'SC' then coalesce(
  (select line.invoice_id
    from audit_logs audit join sales_invoice_lines line on line.organization_id = audit.organization_id
      and line.id::text = audit.diff_json->'sourceLines'->0->>'sourceLineId'
    where audit.organization_id = sales_invoices.organization_id and audit.entity_id = sales_invoices.id
      and audit.entity_type = 'sales_credit' and audit.event_type = 'post'
    order by audit.created_at, audit.id limit 1),
  (select case when count(*) = 1 then min(original.id::text)::uuid end from sales_invoices original
    where original.organization_id = sales_invoices.organization_id and original.customer_id = sales_invoices.customer_id
      and original.doc_type = 'SI' and original.invoice_number = sales_invoices.reference
      and (original.branch_id is null or original.branch_id = sales_invoices.branch_id))
) end`;

export const invoiceSellerId = sql<string | null>`coalesce(sales_invoices.salesperson_id, (
  select source.salesperson_id from sales_invoices source
  where source.id = ${creditedInvoiceId} and source.organization_id = sales_invoices.organization_id
    and source.customer_id = sales_invoices.customer_id and source.doc_type = 'SI'
))`;
