import { z } from '@hono/zod-openapi';
import { isoDateSchema, TRADE_KINDS, TRADE_SORTS, validListRanges } from '@tezaccount/shared';

const masterFields = z.string().max(5000).transform((value, ctx): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Invalid Custom Fields' });

    return z.NEVER;
  }
}).pipe(z.array(z.array(z.string().min(1).max(80)).max(50)).length(4));

export const tradeRegisterQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  sortBy: z.enum(TRADE_SORTS).default('date'),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
  q: z.string().trim().max(120).optional(),
  kind: z.enum([...TRADE_KINDS.sales, ...TRADE_KINDS.purchases]).optional(),
  partyIds: z.string().max(1900).transform(s => s.split(',')).pipe(z.array(z.string().uuid()).max(50)).optional(),
  masterFields: masterFields.optional(),
  dateFrom: isoDateSchema.optional(),
  dateTo: isoDateSchema.optional(),
  status: z.enum(['approved', 'partially_paid', 'paid', 'posted', 'voided', 'draft', 'pending_approval']).optional(),
  docNo: z.string().trim().max(120).optional(),
  numberFrom: z.string().trim().max(80).optional(),
  numberTo: z.string().trim().max(80).optional(),
  minAmount: z.string().optional(),
  maxAmount: z.string().optional(),
  minBalance: z.string().optional(),
  maxBalance: z.string().optional(),
}).strict().refine(validListRanges).refine(q => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo);

export type TradeFilters = z.infer<typeof tradeRegisterQuery>;
