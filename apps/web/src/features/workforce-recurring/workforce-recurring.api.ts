import { requestJson } from '../../app/http-client';

export interface WorkforceOverviewDto {
  today: string;
  employees: Array<{
    id: string;
    code: string;
    name: string;
    email: string | null;
    phone: string | null;
    commissionEligible: boolean;
    commissionRatePct: number;
    status: string;
  }>;
  targets: Array<{
    id: string;
    employeeId: string;
    employeeName: string;
    periodType: string;
    startDate: string;
    endDate: string;
    revenueTarget: number;
    actualRevenue: number;
    attainmentPct: number;
    countTarget: number;
    actualCount: number;
    status: string;
  }>;
  payouts: Array<{
    id: string;
    voucherNo: string;
    employeeName: string;
    periodStart: string;
    periodEnd: string;
    salesBasis: number;
    commissionRatePct: number;
    commission: number;
    taxBasis: string;
    status: string;
    paidDate: string | null;
  }>;
  bankAccounts: Array<{ code: string; name: string }>;
}

export interface RecurringOverviewDto {
  today: string;
  missedCount: number;
  moreDue: boolean;
  queueLimit: number;
  missedQueue: Array<{
    next: boolean;
    pattern: string;
    templateId: string;
    templateName: string;
    templateType: string;
    scheduledDate: string;
    processAsDraft: boolean;
  }>;
  templates: Array<{
    id: string;
    name: string;
    templateType: string;
    processAsDraft: boolean;
    pattern: string;
    intervalCount: number;
    nextRunDate: string | null;
    lastRunDate: string | null;
    remainingOccurrences: number | null;
    status: string;
  }>;
  executions: Array<{
    id: string;
    templateName: string;
    scheduledDate: string;
    status: string;
    generatedVoucherNo: string | null;
    executedAt: string | null;
  }>;
  expenseAccounts: Array<{ code: string; name: string }>;
  bankAccounts: Array<{ code: string; name: string }>;
}

export type RecurringExecution = RecurringOverviewDto['executions'][number] & {
  templateId: string;
  templateType: string;
  pattern: string;
};

export const workforceRecurringApi = {
  getHistory: (query: string, signal?: AbortSignal) =>
    requestJson<{ total: number; rows: RecurringExecution[] }>(`/api/recurring/history?${query}`, { signal }),
  getWorkforce: (signal?: AbortSignal) => requestJson<WorkforceOverviewDto>('/api/workforce/overview', { signal }),
  getRecurring: (signal?: AbortSignal) => requestJson<RecurringOverviewDto>('/api/recurring/overview', { signal }),
  createEmployee: (body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; employee: { code: string } }>('/api/workforce/employees', { method: 'POST', body: JSON.stringify(body) }),
  updateEmployee: (id: string, body: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>(`/api/workforce/employees/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  createTarget: (body: Record<string, unknown>) =>
    requestJson<{ ok: boolean }>('/api/workforce/targets', { method: 'POST', body: JSON.stringify(body) }),
  accrueCommission: (body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; payout: { voucherNo: string } }>('/api/workforce/commissions/accrue', { method: 'POST', body: JSON.stringify(body) }),
  payCommission: (id: string, body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; payout: { voucherNo: string } }>(`/api/workforce/commissions/${id}/pay`, { method: 'POST', body: JSON.stringify(body) }),
  createTemplate: (body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; template: { name: string } }>('/api/recurring/templates', { method: 'POST', body: JSON.stringify(body) }),
  updateTemplateStatus: (id: string, status: 'active' | 'paused' | 'cancelled') =>
    requestJson<{ ok: boolean }>(`/api/recurring/templates/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  executeTemplate: (id: string, scheduledDate?: string) =>
    requestJson<{ ok: boolean; replayed: boolean; execution: { voucherNo: string; status: string } }>(`/api/recurring/templates/${id}/execute`, {
      method: 'POST',
      body: JSON.stringify({ scheduledDate }),
    }),
  runDue: (body: Record<string, unknown>) =>
    requestJson<{ ok: boolean; executedCount: number; failedCount: number }>('/api/recurring/run-due', { method: 'POST', body: JSON.stringify(body) }),
};
