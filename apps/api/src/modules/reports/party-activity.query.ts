import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  accounts, customers, journalEntries as j, journalLines as l, salesInvoices, supplierBills, suppliers, type TezAccountTx,
} from '@tezaccount/db';
import { controlCodesFor, queryPartyBalancesAsOfTx } from '../ledger/party-balances.query.js';
import { masterFieldFilter } from './master-field-filter.js';
import { reportItemsTx } from './report-items.query.js';
import { groupRows, reportPeriod } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

type Side = 'customer' | 'supplier';

export function statementParties(tx: TezAccountTx, req: ReportRunRequest, role: Side) {
  const customer = role === 'customer';
  const p = customer ? customers : suppliers;
  const selected = customer ? req.customerIds : req.supplierIds;

  return tx.select({
    id: p.id, account: p.accountNumber, party: p.businessName, contact: p.contactName, phone: p.phone,
    currency: p.currencyCode, days: p.termDays, status: p.status,
    linked: customer ? customers.linkedSupplierId : suppliers.linkedCustomerId,
  }).from(p).where(and(
    eq(p.organizationId, req.organizationId), req.partyId ? eq(p.id, req.partyId) : undefined,
    selected ? inArray(p.id, selected) : undefined, masterFieldFilter(p.customFields, req),
    req.status ? eq(p.status, req.status) : undefined
  )).orderBy(p.accountNumber);
}

type Party = Awaited<ReturnType<typeof statementParties>>[number] & { role: Side };

function linkedGroups(parties: Party[], req: ReportRunRequest) {
  const ids = new Set([
    ...(req.customerIds ?? []).map(id => 'customer' + id.toLowerCase()),
    ...(req.supplierIds ?? []).map(id => 'supplier' + id.toLowerCase()),
  ]);
  const selected = req.partyId?.toLowerCase();
  const keys = new Map(parties.map(p => [p.role + p.id, p]));
  const edges = new Map(parties.map(p => [p, new Set<Party>()]));

  for (const p of parties) {
    const link = p.linked && keys.get((p.role === 'customer' ? 'supplier' : 'customer') + p.linked);

    if (link) {
      edges.get(p)?.add(link);
      edges.get(link)?.add(p);
    }
  }

  const groups: Party[][] = [];
  const visited = new Set<Party>();

  for (const p of parties) {
    if (visited.has(p)) {
      continue;
    }

    const members = new Set([p]);

    for (const member of members) {
      visited.add(member);

      for (const link of edges.get(member) ?? []) {
        members.add(link);
      }
    }

    const group = [...members];

    if ((!selected && !ids.size) || group.some(m => m.id === selected || ids.has(m.role + m.id))) {
      groups.push(group);
    }
  }

  return groups;
}

async function postings(tx: TezAccountTx, req: ReportRunRequest, role: Side, parties: Party[], detail: boolean) {
  const org = req.organizationId;
  const customer = role === 'customer';
  const doc = customer ? salesInvoices : supplierBills;
  const included = new Map(parties.filter(p => p.role === role).map(p => [p.id, p]));

  if (!included.size) {
    return [];
  }

  const ids = included.size <= 10000 ? [...included.keys()] : undefined;
  const cutoff = req.fromDate && new Date(Date.parse(req.fromDate) - 86400000).toISOString().slice(0, 10);
  const opening = cutoff ? await queryPartyBalancesAsOfTx(tx, org, role, cutoff, ids) : new Map<string, bigint>();
  const records = await tx.select({
    id: j.id, created: j.createdAt, partyId: l.partyId, date: j.entryDate, type: j.voucherType, number: j.voucherNo, reference: j.reference,
    source: j.sourceEntityType, docId: doc.id, docType: doc.docType, debit: sql`sum(${l.debitBaseMinor})`.mapWith(BigInt),
    credit: sql`sum(${l.creditBaseMinor})`.mapWith(BigInt),
  }).from(l).innerJoin(j, and(eq(j.organizationId, org), eq(j.id, l.journalEntryId)))
    .innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, l.accountId)))
    .leftJoin(doc, and(eq(doc.organizationId, org), eq(doc.journalEntryId, j.id)))
    .where(and(
      eq(l.organizationId, org), eq(l.partyType, role), inArray(accounts.code, controlCodesFor(role)),
      ids ? inArray(l.partyId, ids) : undefined, inArray(j.status, ['posted', 'reversed']), reportPeriod(j.entryDate, req)
    )).groupBy(l.partyId, j.id, doc.id);
  const documents = detail ? records.flatMap(r => r.docId && r.partyId && included.has(r.partyId) ? [r.docId] : []) : [];
  const items = await reportItemsTx(tx, org, customer, documents);
  const grouped = groupRows(records, r => r.partyId ?? '');
  const byParty = new Map(grouped.map(g => [g[0].partyId, g]));

  return [...included.values()].map(p => ({
    party: p, brought: opening.get(p.id) ?? 0n,
    entries: (byParty.get(p.id) ?? []).map(e => {
      const refund = e.source === 'sales_credit_refund';

      return { ...e, party: p, items: items.get(e.docId ?? ''), refund, orderNumber: refund && e.reference ? e.reference : e.number };
    }),
  }));
}

export async function statementGroups(tx: TezAccountTx, req: ReportRunRequest, variant: string, hideCost = false) {
  const combined = variant.startsWith('combined_');
  const parties: Party[] = [];
  const expand = combined && (variant !== 'combined_summary' || req.partyId || req.customerIds || req.supplierIds);
  const filters = expand ? { ...req, partyId: undefined, customerIds: undefined, supplierIds: undefined } : req;

  for (const role of ['customer', 'supplier'] as const) {
    if ((role === 'supplier' && hideCost) || (req.accountRole && role !== req.accountRole)) {
      continue;
    }

    if (combined || variant.startsWith(role + '_')) {
      const rows = await statementParties(tx, filters, role);

      parties.push(...rows.map(p => ({ ...p, role })));
    }
  }

  return expand ? linkedGroups(parties, req) : parties.map(p => [p]);
}

export async function partyActivity(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const combined = variant.startsWith('combined_');
  const detail = variant.endsWith('_detail');
  const groups = await statementGroups(tx, req, variant);
  const selected = groups.flat();
  const customers = await postings(tx, req, 'customer', selected, detail);
  const suppliers = await postings(tx, req, 'supplier', selected, detail);
  const byParty = new Map([...customers, ...suppliers].map(p => [p.party, p]));

  return groups.map(group => {
    const members = group.flatMap(p => byParty.get(p) ?? []);
    const brought = members.reduce((sum, m) => sum + (combined && m.party.role === 'supplier' ? -m.brought : m.brought), 0n);
    const entries = members.flatMap(m => m.entries).sort((a, b) =>
      a.date.localeCompare(b.date) || a.created.getTime() - b.created.getTime() || a.orderNumber.localeCompare(b.orderNumber)
      || Number(a.refund) - Number(b.refund) || a.number.localeCompare(b.number) || a.id.localeCompare(b.id)
    );

    return {
      account: group.map(p => p.account).join(' / '), party: [...new Set(group.map(p => p.party))].join(' / '),
      brought, entries, members: group,
    };
  });
}
