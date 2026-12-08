import type { TFunction } from 'i18next';
import { i18n } from '../i18n';
import { ApiHttpError, type ApiClientErrorCode } from './http-client';

export const API_ERROR_KEYS = {
  emptyResponse: 'apiError.emptyResponse',
  invalidJson: 'apiError.invalidJson',
  httpStatus: 'apiError.httpStatus',
  networkError: 'apiError.networkError',
} as const satisfies Record<ApiClientErrorCode, string>;

export function formatApiError(error: unknown, t: TFunction<'common'>): string | null {
  if (error instanceof ApiHttpError && error.code && error.params) {
    return t(API_ERROR_KEYS[error.code], error.params);
  }

  return error instanceof Error ? error.message : null;
}

export function apiErrorMessage(error: unknown): string {
  return formatApiError(error, i18n.getFixedT(null, 'common')) ?? String(error);
}
