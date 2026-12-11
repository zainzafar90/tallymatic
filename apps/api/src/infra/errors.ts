import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { AccountingValidationError, InvalidTransitionError } from '@tezaccount/accounting-core';
import { extractPgErrorDetails, logError, logWarn, redactLogPath } from './logger.js';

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

function readErrorContext(c: Context) {
  const vars = c.var as {
    requestId?: string;
    organizationId?: string;
    actorId?: string;
    actorRole?: string;
  };

  if (vars.requestId) {
    c.header('X-Request-Id', vars.requestId);
  }

  return {
    requestId: vars.requestId,
    method: c.req.method,
    path: redactLogPath(c.req.path),
    organizationId: vars.organizationId,
    actorId: vars.actorId,
    actorRole: vars.actorRole,
  };
}

function errorBody(code: string, error: string, requestId?: string) {
  return requestId ? { ok: false, code, error, requestId } : { ok: false, code, error };
}

export function handleApiError(err: Error, c: Context): Response {
  const ctx = readErrorContext(c);

  if (err instanceof DomainError) {
    if (err.statusCode >= 500) {
      logError('api.domain_5xx', err.message, err, { ...ctx, status: err.statusCode, errorCode: err.code });
    }

    return c.json(errorBody(err.code, err.message, ctx.requestId), err.statusCode);
  }

  if (err instanceof InvalidTransitionError) {
    return c.json(errorBody(err.code, err.message, ctx.requestId), 409);
  }

  if (err instanceof AccountingValidationError) {
    return c.json(errorBody(err.code, err.message, ctx.requestId), 400);
  }

  if (err instanceof HTTPException) {
    if (err.status >= 500) {
      logError('api.http_5xx', err.message || 'HTTP exception', err, { ...ctx, status: err.status });
    }

    return c.json(
      errorBody('BAD_REQUEST', err.message || 'Malformed request', ctx.requestId),
      err.status as ContentfulStatusCode
    );
  }

  const pg = extractPgErrorDetails(err);
  const pgCode = pg?.code;
  const safePgFields = {
    pgCode,
    pgConstraint: pg?.constraint,
    pgTable: pg?.table,
    pgWhere: pg?.where,
  };

  if (pgCode === '23505' || pgCode === '40001' || pgCode === '40P01') {
    logWarn('db.conflict', `PostgreSQL conflict (${pgCode})`, { ...ctx, ...safePgFields, status: 409 });

    return c.json(errorBody('UNIQUE_CONFLICT', 'Duplicate record or concurrent conflict', ctx.requestId), 409);
  }

  if (pgCode === 'P0001') {
    logError('db.invariant_violation', pg?.message ?? 'PostgreSQL trigger invariant violated', undefined, {
      ...ctx,
      ...safePgFields,
      pgMessage: pg?.message,
      status: 409,
    });

    return c.json(
      errorBody('INVARIANT_CONFLICT', 'Ledger or terminal state invariant violated', ctx.requestId),
      409
    );
  }

  if (pgCode === '23503' || pgCode === '23514' || pgCode === '22P02' || pgCode === '22003' || pgCode === '22023') {
    logWarn('db.constraint_error', `PostgreSQL constraint/input error (${pgCode})`, {
      ...ctx,
      ...safePgFields,
      status: 400,
    });

    return c.json(
      errorBody('INVALID_REFERENCE', 'Invalid input or referenced record in this organization', ctx.requestId),
      400
    );
  }

  logError('api.exception', `Unhandled API exception: ${err.message}`, err, { ...ctx, status: 500 });

  return c.json(errorBody('INTERNAL_ERROR', 'Internal server error', ctx.requestId), 500);
}
