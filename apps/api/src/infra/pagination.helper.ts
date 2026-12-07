import { z } from '@hono/zod-openapi';
import { DomainError } from './errors.js';

const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
  q: z.string().max(120).optional(),
  slim: z.enum(['0', '1', 'true', 'false']).optional(),
});

export interface ParsedPageQuery {
  limit?: number;
  offset: number;
  q?: string;
  slim: boolean;
  isActive: boolean;
}

export function parseListPageQuery(raw: Record<string, string | undefined>): ParsedPageQuery {
  const parsed = pageQuerySchema.safeParse({
    limit: raw.limit !== undefined && raw.limit !== '' ? raw.limit : undefined,
    offset: raw.offset !== undefined && raw.offset !== '' ? raw.offset : undefined,
    q: raw.q,
    slim: raw.slim,
  });

  if (!parsed.success) {
    throw new DomainError('Invalid pagination query parameters (limit/offset must be integers)', 400, 'INVALID_PAGINATION');
  }

  const slim = parsed.data.slim === '1' || parsed.data.slim === 'true';
  const q = parsed.data.q?.trim() || undefined;
  const isActive = parsed.data.limit !== undefined || slim || Boolean(q);

  return {
    limit: parsed.data.limit,
    offset: parsed.data.offset ?? 0,
    q,
    slim,
    isActive,
  };
}
