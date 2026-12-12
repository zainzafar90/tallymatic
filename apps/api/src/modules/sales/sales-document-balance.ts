import { sql } from 'drizzle-orm';
import { salesInvoices } from '@tezaccount/db';

/* Missing credit history differs from explicit zero. */
export const salesCreditRemaining = sql`case when ${salesInvoices.creditedMinor} <> 0 then
  greatest(0, ${salesInvoices.totalMinor} - ${salesInvoices.creditedMinor})
  else (select greatest(0, ${salesInvoices.totalMinor} - (a.diff_json->>'appliedToInvoice')::numeric)
    from audit_logs a
    where a.organization_id = ${salesInvoices.organizationId} and a.entity_id = ${salesInvoices.id}
      and a.entity_type = 'sales_credit' and a.event_type = 'post'
      and a.diff_json->>'appliedToInvoice' ~ '^[0-9]+$'
    order by a.created_at, a.id limit 1)
  end`;

export const salesBalance = sql`case when ${salesInvoices.docType} = 'SC' then ${salesCreditRemaining}
  else ${salesInvoices.balanceDueMinor} end`.mapWith((value: string | null) => value === null ? null : BigInt(value));
