import { and, sql, type SQL } from 'drizzle-orm';
import { z } from '@hono/zod-openapi';
import { isoDateSchema, validListRanges, type ListRanges } from '@tezaccount/shared';
import { DomainError } from './errors.js';
import type { SortDirection } from './list-sort.helper.js';

export type SearchTextColumn = 'search_text' | 'c.search_text' | 's.search_text' | 'p.search_text';

const SEARCH_COLUMN_MAP: Record<SearchTextColumn, SQL> = {
  search_text: sql`search_text`,
  'c.search_text': sql`c.search_text`,
  's.search_text': sql`s.search_text`,
  'p.search_text': sql`p.search_text`,
};

const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
  q: z.string().max(120).optional(),
  slim: z.enum(['0', '1', 'true', 'false']).optional(),
  docType: z.enum(['SI', 'SC']).optional(),
  statusFilter: z.enum(['all', 'open', 'paid']).optional(),
  status: z.enum(['active', 'inactive', 'archived', 'all']).optional(),
  stockFilter: z.enum(['all', 'in_stock', 'low_stock', 'out_of_stock', 'oversold']).optional(),
  categoryId: z.string().uuid().optional(),
  businessUnitId: z.string().uuid().optional(),
  entity: z.enum(['customers', 'suppliers', 'products']).optional(),
  customerId: z.string().uuid().optional(),
  customerIds: z.string().max(1900).refine((val) => val.split(',').every((s) => z.string().uuid().safeParse(s.trim()).success)).optional(),
  supplierId: z.string().uuid().optional(),
  paymentMode: z.enum(['all', 'cash', 'bank_transfer', 'cheque', 'wallet', 'online_wallet', 'card', 'pdc', 'contra']).optional(),
  tab: z.enum(['bills', 'orders', 'payments']).optional(),
  sortBy: z.string().regex(/^[a-zA-Z0-9_]{1,40}$/).optional(),
  sortDir: z.enum(['asc', 'desc']).optional(),
  dateFrom: isoDateSchema.optional(),
  dateTo: isoDateSchema.optional(),
  docNo: z.string().trim().max(120).optional(),
  numberFrom: z.string().trim().max(80).optional(),
  numberTo: z.string().trim().max(80).optional(),
  documentStatus: z.enum(['all', 'posted', 'voided', 'approved', 'partially_paid', 'paid', 'overdue', 'unallocated']).optional(),
  bankAccountId: z.string().uuid().optional(),
  minAmount: z.string().optional(),
  maxAmount: z.string().optional(),
  minBalance: z.string().optional(),
  maxBalance: z.string().optional(),
}).refine(validListRanges);

export interface ParsedPageQuery extends ListRanges {
  limit?: number;
  offset: number;
  q?: string;
  slim: boolean;
  docType?: 'SI' | 'SC';
  statusFilter?: 'all' | 'open' | 'paid';
  recordStatus?: 'active' | 'inactive' | 'all';
  stockFilter?: 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'oversold';
  categoryId?: string;
  businessUnitId?: string;
  entity?: 'customers' | 'suppliers' | 'products';
  customerId?: string;
  customerIds?: string[];
  supplierId?: string;
  documentStatus?: 'all' | 'posted' | 'voided' | 'approved' | 'partially_paid' | 'paid' | 'overdue' | 'unallocated';
  bankAccountId?: string;
  paymentMode?: 'all' | 'cash' | 'bank_transfer' | 'cheque' | 'wallet' | 'online_wallet' | 'card' | 'pdc' | 'contra';
  tab?: 'bills' | 'orders' | 'payments';
  sortBy?: string;
  sortDir?: SortDirection;
  dateFrom?: string;
  dateTo?: string;
  isActive: boolean;
}

export function escapeLikeToken(token: string): string {
  return token.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export function buildSearchTextTokenSql(rawQuery: string, columnKey: SearchTextColumn = 'search_text'): SQL | undefined {
  const tokens = rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return undefined;
  }

  const col = SEARCH_COLUMN_MAP[columnKey];
  const parts = tokens.map((tok) => sql`${col} LIKE ${`%${escapeLikeToken(tok)}%`} ESCAPE '\\'`);

  return parts.length === 1 ? parts[0] : and(...parts);
}

export function parseListPageQuery(raw: Record<string, string | undefined>): ParsedPageQuery {
  const opt = (v: string | undefined) => (v !== undefined && v !== '' ? v : undefined);
  const parsed = pageQuerySchema.safeParse({
    limit: opt(raw.limit),
    offset: opt(raw.offset),
    q: raw.q,
    slim: opt(raw.slim),
    docType: opt(raw.docType),
    statusFilter: opt(raw.statusFilter),
    status: opt(raw.status),
    stockFilter: opt(raw.stockFilter),
    categoryId: opt(raw.categoryId),
    businessUnitId: opt(raw.businessUnitId),
    entity: opt(raw.entity),
    customerId: opt(raw.customerId),
    customerIds: opt(raw.customerIds),
    supplierId: opt(raw.supplierId),
    paymentMode: opt(raw.paymentMode),
    tab: opt(raw.tab),
    sortBy: opt(raw.sortBy),
    sortDir: opt(raw.sortDir),
    dateFrom: opt(raw.dateFrom),
    dateTo: opt(raw.dateTo),
    docNo: opt(raw.docNo),
    numberFrom: opt(raw.numberFrom),
    numberTo: opt(raw.numberTo),
    documentStatus: opt(raw.documentStatus),
    bankAccountId: opt(raw.bankAccountId),
    minAmount: opt(raw.minAmount),
    maxAmount: opt(raw.maxAmount),
    minBalance: opt(raw.minBalance),
    maxBalance: opt(raw.maxBalance),
  });

  if (!parsed.success) {
    throw new DomainError('Invalid pagination or filter query parameters', 400, 'INVALID_PAGINATION');
  }

  const slim = parsed.data.slim === '1' || parsed.data.slim === 'true';
  const q = parsed.data.q?.trim() || undefined;
  const {
    docType, statusFilter, status: rawStatus, stockFilter, categoryId, businessUnitId,
    entity, customerId, supplierId, paymentMode, tab, sortBy, sortDir, dateFrom, dateTo,
  } = parsed.data;
  const recordStatus: 'active' | 'inactive' | 'all' | undefined =
    rawStatus === 'archived' ? 'inactive' : rawStatus;
  const customerIds = parsed.data.customerIds?.split(',').map((s) => s.trim());
  const { docNo, numberFrom, numberTo, documentStatus, bankAccountId, minAmount, maxAmount, minBalance, maxBalance } = parsed.data;
  const hasFilter =
    Boolean(docNo || numberFrom || numberTo || documentStatus || bankAccountId) ||
    Boolean(minAmount || maxAmount || minBalance || maxBalance) ||
    Boolean(docType) ||
    Boolean(statusFilter && statusFilter !== 'all') ||
    Boolean(recordStatus) ||
    Boolean(stockFilter && stockFilter !== 'all') ||
    Boolean(categoryId) ||
    Boolean(businessUnitId) ||
    Boolean(entity) ||
    Boolean(customerId) ||
    Boolean(customerIds) ||
    Boolean(supplierId) ||
    Boolean(paymentMode && paymentMode !== 'all') ||
    Boolean(tab) ||
    Boolean(sortBy) ||
    Boolean(dateFrom) ||
    Boolean(dateTo);
  const isActive = parsed.data.limit !== undefined || slim || Boolean(q) || hasFilter;

  return {
    limit: parsed.data.limit,
    offset: parsed.data.offset ?? 0,
    q,
    slim,
    docType,
    statusFilter,
    recordStatus,
    stockFilter,
    categoryId,
    businessUnitId,
    entity,
    customerId,
    customerIds,
    supplierId,
    paymentMode,
    tab,
    sortBy,
    sortDir,
    dateFrom,
    dateTo,
    docNo, numberFrom, numberTo, documentStatus, bankAccountId,
    minAmount, maxAmount, minBalance, maxBalance,
    isActive,
  };
}

export function resolvePage(page: { limit?: number; offset: number }, fallbackLimit = 50): { limit: number; offset: number } {
  return { limit: page.limit ?? fallbackLimit, offset: page.offset };
}
