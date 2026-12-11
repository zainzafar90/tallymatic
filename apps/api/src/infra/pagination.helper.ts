import { and, sql, type SQL } from 'drizzle-orm';
import { z } from '@hono/zod-openapi';
import { DomainError } from './errors.js';

const isoDateQuery = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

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
  entity: z.enum(['customers', 'suppliers', 'products']).optional(),
  customerId: z.string().uuid().optional(),
  customerIds: z.string().max(1900).refine((val) => val.split(',').every((s) => z.string().uuid().safeParse(s.trim()).success)).optional(),
  dateFrom: isoDateQuery.optional(),
  dateTo: isoDateQuery.optional(),
});

export interface ParsedPageQuery {
  limit?: number;
  offset: number;
  q?: string;
  slim: boolean;
  docType?: 'SI' | 'SC';
  statusFilter?: 'all' | 'open' | 'paid';
  recordStatus?: 'active' | 'inactive' | 'all';
  stockFilter?: 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'oversold';
  categoryId?: string;
  entity?: 'customers' | 'suppliers' | 'products';
  customerId?: string;
  customerIds?: string[];
  dateFrom?: string;
  dateTo?: string;
  isActive: boolean;
}

export function escapeLikeToken(token: string): string {
  return token.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export function buildSearchTextTokenSql(rawQuery: string, columnSql = 'search_text'): SQL | undefined {
  const tokens = rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return undefined;
  }

  const col = sql.raw(columnSql);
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
    entity: opt(raw.entity),
    customerId: opt(raw.customerId),
    customerIds: opt(raw.customerIds),
    dateFrom: opt(raw.dateFrom),
    dateTo: opt(raw.dateTo),
  });

  if (!parsed.success) {
    throw new DomainError('Invalid pagination or filter query parameters', 400, 'INVALID_PAGINATION');
  }

  const slim = parsed.data.slim === '1' || parsed.data.slim === 'true';
  const q = parsed.data.q?.trim() || undefined;
  const { docType, statusFilter, status: rawStatus, stockFilter, categoryId, entity, customerId, dateFrom, dateTo } = parsed.data;
  const recordStatus: 'active' | 'inactive' | 'all' | undefined =
    rawStatus === 'archived' ? 'inactive' : rawStatus;
  const customerIds = parsed.data.customerIds?.split(',').map((s) => s.trim());
  const hasFilter =
    Boolean(docType) ||
    Boolean(statusFilter && statusFilter !== 'all') ||
    Boolean(recordStatus) ||
    Boolean(stockFilter && stockFilter !== 'all') ||
    Boolean(categoryId) ||
    Boolean(entity) ||
    Boolean(customerId) ||
    Boolean(customerIds) ||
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
    entity,
    customerId,
    customerIds,
    dateFrom,
    dateTo,
    isActive,
  };
}

export function resolvePage(page: { limit?: number; offset: number }, fallbackLimit = 50): { limit: number; offset: number } {
  return { limit: page.limit ?? fallbackLimit, offset: page.offset };
}
