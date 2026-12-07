import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { AccountingValidationError, InvalidTransitionError } from '@tallymatic/accounting-core';

export class DomainError extends Error {
  readonly statusCode: ContentfulStatusCode;
  readonly code: string;

  constructor(message: string, statusCode: ContentfulStatusCode = 400, code = 'DOMAIN_ERROR') {
    super(message);
    this.name = 'DomainError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class UnauthorizedError extends DomainError {
  constructor(message = 'Authentication required') {
    super(message, 401, 'UNAUTHORIZED');
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends DomainError {
  constructor(message = 'Insufficient permissions for this operation') {
    super(message, 403, 'FORBIDDEN');
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends DomainError {
  constructor(message: string) {
    super(message, 404, 'NOT_FOUND');
    this.name = 'NotFoundError';
  }
}

export class StateConflictError extends DomainError {
  constructor(message: string, code = 'STATE_CONFLICT') {
    super(message, 409, code);
    this.name = 'StateConflictError';
  }
}

function extractPgCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }

  const record = err as { code?: unknown; cause?: { code?: unknown } };

  if (typeof record.code === 'string') {
    return record.code;
  }

  if (typeof record.cause?.code === 'string') {
    return record.cause.code;
  }

  return undefined;
}

export function handleApiError(err: Error, c: Context): Response {
  if (err instanceof DomainError) {
    return c.json({ ok: false, code: err.code, error: err.message }, err.statusCode);
  }

  if (err instanceof InvalidTransitionError) {
    return c.json({ ok: false, code: err.code, error: err.message }, 409);
  }

  if (err instanceof AccountingValidationError) {
    return c.json({ ok: false, code: err.code, error: err.message }, 400);
  }

  if (err instanceof HTTPException) {
    return c.json(
      { ok: false, code: 'BAD_REQUEST', error: err.message || 'Malformed request' },
      err.status as ContentfulStatusCode
    );
  }

  const pgCode = extractPgCode(err);

  if (pgCode === '23505' || pgCode === '40001' || pgCode === '40P01') {
    return c.json({ ok: false, code: 'UNIQUE_CONFLICT', error: 'Duplicate record or concurrent conflict' }, 409);
  }

  if (pgCode === 'P0001') {
    return c.json({ ok: false, code: 'INVARIANT_CONFLICT', error: 'Ledger or terminal state invariant violated' }, 409);
  }

  if (pgCode === '23503' || pgCode === '23514' || pgCode === '22P02' || pgCode === '22003') {
    return c.json({ ok: false, code: 'INVALID_REFERENCE', error: 'Invalid input or referenced record in this organization' }, 400);
  }

  process.stderr.write(`[API 500] ${err.stack ?? err.message}\n`);

  return c.json({ ok: false, code: 'INTERNAL_ERROR', error: 'Internal server error' }, 500);
}
