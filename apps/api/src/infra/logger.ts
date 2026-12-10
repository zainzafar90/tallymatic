import { randomUUID } from 'node:crypto';

export type LogLevel = 'info' | 'warn' | 'error';

export interface PgErrorDetails {
  code?: string;
  message?: string;
  detail?: string;
  constraint?: string;
  table?: string;
  where?: string;
}

export interface LogRecord {
  ts: string;
  level: LogLevel;
  service: 'tezaccount-api';
  env: string;
  event: string;
  message: string;
  [key: string]: unknown;
}

export type LogSink = (record: LogRecord) => void;

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

const loggerState: { env: string; silent: boolean; sink: LogSink | null } = {
  env: 'development',
  silent: false,
  sink: null,
};

function truncate(value: string | undefined, maxLen: number): string | undefined {
  if (!value) {
    return undefined;
  }

  return value.length > maxLen ? `${value.slice(0, maxLen)}...` : value;
}

function readStringField(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];

  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

export function extractPgErrorDetails(err: unknown): PgErrorDetails | undefined {
  if (typeof err !== 'object' || err === null) {
    return undefined;
  }

  const root = err as Record<string, unknown>;
  const cause = typeof root.cause === 'object' && root.cause !== null ? (root.cause as Record<string, unknown>) : undefined;
  const source = readStringField(root, 'code') ? root : cause;

  if (!source) {
    return undefined;
  }

  const code = readStringField(source, 'code');

  if (!code) {
    return undefined;
  }

  const details: PgErrorDetails = {
    code,
    message: truncate(readStringField(source, 'message'), 500),
    detail: truncate(readStringField(source, 'detail'), 500),
    constraint: readStringField(source, 'constraint'),
    table: readStringField(source, 'table'),
    where: truncate(readStringField(source, 'where'), 400),
  };

  return details;
}

export function normalizeRequestId(raw?: string | null): string {
  const trimmed = raw?.trim();

  if (trimmed && REQUEST_ID_RE.test(trimmed)) {
    return trimmed;
  }

  return randomUUID();
}

export function configureLogger(opts: { env?: string; silent?: boolean }): void {
  if (opts.env !== undefined) {
    loggerState.env = opts.env;
  }

  if (opts.silent !== undefined) {
    loggerState.silent = opts.silent;
  }
}

export function setLogSinkForTest(sink: LogSink | null): void {
  loggerState.sink = sink;
}

function serializeRecord(record: LogRecord): string {
  return JSON.stringify(record, (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value));
}

function cleanDefined(fields?: Record<string, unknown>): Record<string, unknown> {
  if (!fields) {
    return {};
  }

  const cleaned: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }

  return cleaned;
}

function formatErrorFields(err?: unknown): Record<string, unknown> {
  if (err === undefined || err === null) {
    return {};
  }

  if (err instanceof Error) {
    const pg = extractPgErrorDetails(err);

    return cleanDefined({
      errorName: err.name,
      errorMessage: truncate(err.message, 600),
      stack: truncate(err.stack, 4000),
      pgCode: pg?.code,
      pgConstraint: pg?.constraint,
      pgTable: pg?.table,
      pgDetail: pg?.detail,
      pgMessage: pg?.message,
      pgWhere: pg?.where,
    });
  }

  return {
    errorName: 'NonErrorThrow',
    errorMessage: truncate(String(err), 600),
  };
}

function emitLog(
  level: LogLevel,
  event: string,
  message: string,
  fields?: Record<string, unknown>,
  err?: unknown
): void {
  const record: LogRecord = {
    ts: new Date().toISOString(),
    level,
    service: 'tezaccount-api',
    env: loggerState.env,
    event,
    message: truncate(message, 600) ?? message,
    ...cleanDefined(fields),
    ...formatErrorFields(err),
  };

  if (loggerState.sink) {
    loggerState.sink(record);

    return;
  }

  if (loggerState.silent) {
    return;
  }

  const line = `${serializeRecord(record)}\n`;

  if (level === 'error') {
    process.stderr.write(line);

    return;
  }

  process.stdout.write(line);
}

export function logInfo(event: string, message: string, fields?: Record<string, unknown>): void {
  emitLog('info', event, message, fields);
}

export function logWarn(event: string, message: string, fields?: Record<string, unknown>, err?: unknown): void {
  emitLog('warn', event, message, fields, err);
}

export function logError(event: string, message: string, err?: unknown, fields?: Record<string, unknown>): void {
  emitLog('error', event, message, fields, err);
}
