import { REPORT_ENGINES, reportFilters } from '@tezaccount/shared';
import { DomainError, ForbiddenError, NotFoundError } from '../../infra/errors.js';
import type { ReportRunRequest } from './report-types.js';

const ENGINE_BY_ID = new Map(REPORT_ENGINES.map((e) => [e.id, e]));

export function requireEngineForRequest(req: Pick<ReportRunRequest, 'engineId' | 'partyId' | 'presetName'>) {
  const engine = ENGINE_BY_ID.get(req.engineId);

  if (!engine) {
    throw new NotFoundError(`Unknown report engine: ${req.engineId}`);
  }

  if (req.partyId && !reportFilters(req.engineId, req.presetName).party) {
    throw new DomainError(`Report "${engine.name}" does not support a party filter`, 400, 'PARTY_FILTER_UNSUPPORTED');
  }

  return engine;
}

export function requirePartyReportAccess(variant: string, hasAny: (keys: string[]) => boolean) {
  const resources: Record<string, string[]> = {
    customer_directory: ['customers', 'sales_reports'],
    supplier_directory: ['suppliers', 'purchase_reports'],
    supplier_statement: ['suppliers'],
    supplier_statement_detail: ['suppliers'],
  };
  const statement = ['customer_statement', 'customer_statement_detail', 'customer_outstanding'].includes(variant);
  const required = statement ? ['sales_invoices', 'tranche_receipts', 'combined_statements'] : resources[variant];

  if (required && !hasAny(required)) {
    throw new ForbiddenError('Party report requires permission to view ' + required.join(' or '));
  }
}
