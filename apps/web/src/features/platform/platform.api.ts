import { requestJson } from '../../app/http-client';

export interface PlatformOverviewResponse {
  subscription: { planCode: string; planName: string; billingCycle: string; enabledAddons: string[] };
  plans: Array<{ id: string; code: string; name: string; monthlyPrice: number; annualPrice: number; maxUsers: number; maxLocations: number }>;
  integrations: Array<{ id: string; provider: string; displayName: string; enabled: boolean; status: string; hasWebhookSecret: boolean; lastSyncedAt: string | null }>;
  outboundMessages: Array<{ id: string; channel: string; recipient: string; subject: string | null; status: string; createdAt: string }>;
  importBatches: Array<{ id: string; entityType: string; sourceFormat: string; status: string; totalRows: number; importedRows: number; skippedRows: number; createdAt: string }>;
  portalPayments: Array<{ id: string; customerName: string; provider: string; referenceNo: string; amount: number; status: string; createdAt: string }>;
}

export function fetchPlatformOverview(): Promise<PlatformOverviewResponse> {
  return requestJson<PlatformOverviewResponse>('/api/platform/overview');
}

export function updatePlanApi(payload: { planCode: string; billingCycle: 'monthly' | 'annual' }) {
  return requestJson('/api/platform/plan', { method: 'POST', body: JSON.stringify(payload) });
}

export function toggleAddonApi(payload: { addonKey: string; enabled: boolean }) {
  return requestJson('/api/platform/addons', { method: 'POST', body: JSON.stringify(payload) });
}

export function configureIntegrationApi(payload: Record<string, unknown>) {
  return requestJson('/api/platform/integrations', { method: 'POST', body: JSON.stringify(payload) });
}

export function queueMessageApi(payload: Record<string, unknown>) {
  return requestJson('/api/platform/messages', { method: 'POST', body: JSON.stringify(payload) });
}

export interface ImportBatchResult {
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  dryRun: boolean;
  errors: Array<{ row: number; reason: string }>;
}

export function runOctalImportApi(payload: Record<string, unknown> & { idempotencyKey?: string }) {
  const { idempotencyKey, ...body } = payload;
  const headers: Record<string, string> = {};

  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  return requestJson<{ ok: boolean; import: ImportBatchResult }>(
    '/api/platform/import',
    { method: 'POST', headers, body: JSON.stringify(body) }
  );
}
