import { REPORT_ENGINES } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import type { ReportRunRequest } from './report-types.js';

const ENGINE_BY_ID = new Map(REPORT_ENGINES.map((e) => [e.id, e]));

export function requireEngineForRequest(req: Pick<ReportRunRequest, 'engineId' | 'partyId'>) {
  const engine = ENGINE_BY_ID.get(req.engineId);

  if (!engine) {
    throw new NotFoundError(`Unknown report engine: ${req.engineId}`);
  }

  if (req.partyId && !engine.partyScope) {
    throw new DomainError(`Report "${engine.name}" does not support a party filter`, 400, 'PARTY_FILTER_UNSUPPORTED');
  }

  return engine;
}
