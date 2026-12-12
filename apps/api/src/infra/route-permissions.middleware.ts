import { DOCUMENT_DRAFT_RESOURCES } from '@tezaccount/shared';
import type { MiddlewareHandler } from 'hono';
import { ForbiddenError } from './errors.js';
import type { ApiEnv } from './tenant-context.js';

interface RoutePermRule {
  method: string;
  pattern: RegExp;
  anyOf: ReadonlyArray<readonly [string, string]>;
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const EXEMPT_PREFIXES = ['/api/auth/', '/api/onboarding/', '/api/public/', '/api/session'];
const EXEMPT_EXACT = new Set([
  'POST:/api/reports/run',
  'POST:/api/reports/export',
  'POST:/api/sales/invoices/preview',
  'POST:/api/settings/smart/favourites/toggle',
]);

function r(method: string, regex: string, ...anyOf: ReadonlyArray<readonly [string, string]>): RoutePermRule {
  return { method, pattern: new RegExp(regex), anyOf };
}

/* Maps every state-changing tenant endpoint to catalog RBAC scopes */
const WRITE_ROUTE_RULES: readonly RoutePermRule[] = [
  /* Sales & Tranches */
  r('POST', '^/api/sales/invoices$', ['sales_invoices', 'add']),
  r('POST', '^/api/drafts/[^/]+$', ...Object.values(DOCUMENT_DRAFT_RESOURCES).map(scope => [scope, 'add'] as const)),
  r('DELETE', '^/api/drafts/[^/]+/[^/]+$', ...Object.values(DOCUMENT_DRAFT_RESOURCES).map(scope => [scope, 'add'] as const)),
  r('POST', '^/api/sales/invoices/batch$', ['sales_invoices', 'add']),
  r('POST', '^/api/sales/invoices/[^/]+/void$', ['sales_invoices', 'void']),
  r('POST', '^/api/document-reviews/[^/]+/[^/]+$', ['purchase_orders', 'approve'], ['sales_orders', 'approve'], ['sales_quotations', 'approve']),
  r('POST', '^/api/sales/orders$', ['sales_orders', 'add']),
  r('POST', '^/api/sales/pipeline$', ['sales_orders', 'add'], ['sales_quotations', 'add']),
  r('PATCH', '^/api/sales/quotes/[^/]+$', ['sales_quotations', 'edit'], ['sales_quotations', 'modify']),
  r('POST', '^/api/sales/quotes/[^/]+/approve$', ['sales_quotations', 'approve']),
  r('POST', '^/api/sales/quotes/[^/]+/(reject|reopen)$', ['sales_quotations', 'edit'], ['sales_quotations', 'modify']),
  r('POST', '^/api/sales/quotes/[^/]+/convert$', ['sales_orders', 'add']),
  r('POST', '^/api/sales/orders/[^/]+/dispatch$', ['gdn', 'add']),
  r('POST', '^/api/sales/orders/[^/]+/dispatch/[^/]+/void$', ['gdn', 'void']),
  r('POST', '^/api/sales/orders/[^/]+/invoice$', ['sales_invoices', 'add']),
  r('POST', '^/api/sales/orders/[^/]+/fulfill$', ['sales_orders', 'modify']),
  r('POST', '^/api/sales/credits$', ['sales_credits', 'add']),
  r('POST', '^/api/sales/credits/[^/]+/offset$', ['sales_credits', 'modify']),
  r('POST', '^/api/sales/tranches(?:/batch)?$', ['tranche_receipts', 'add']),
  r('POST', '^/api/sales/receipts/[^/]+/allocate$', ['tranche_receipts', 'add']),
  r('POST', '^/api/sales/receipts/[^/]+/void$', ['tranche_receipts', 'void']),
  r('POST', '^/api/sales/receipts/[^/]+/refund$', ['customer_refunds', 'add']),
  /* Purchases & Payables */
  r('POST', '^/api/purchases/goods-receipts$', ['grn', 'add']),
  r('POST', '^/api/purchases/goods-receipts/[^/]+/void$', ['grn', 'void']),
  r('POST', '^/api/purchases/orders$', ['purchase_orders', 'add']),
  r('POST', '^/api/purchases/bills$', ['supplier_bills', 'add']),
  r('POST', '^/api/purchases/bills/[^/]+/void$', ['supplier_bills', 'void']),
  r('POST', '^/api/purchases/payments$', ['supplier_payments', 'add']),
  r('POST', '^/api/purchases/payments/[^/]+/void$', ['supplier_payments', 'void']),
  r('POST', '^/api/purchases/credits$', ['supplier_credits', 'add']),
  /* Banking & PDC */
  r('POST', '^/api/banking/vouchers$', ['expense_vouchers', 'add'], ['other_receipts', 'add']),
  r('POST', '^/api/banking/transfers$', ['bank_transfers', 'add']),
  r('POST', '^/api/banking/contra$', ['contra_payments', 'add']),
  r('POST', '^/api/banking/pdcs$', ['pdc_receivable', 'add'], ['pdc_payable', 'add']),
  r('POST', '^/api/banking/pdcs/[^/]+/print$', ['pdc_payable', 'print']),
  r('POST', '^/api/banking/pdcs/[^/]+/transition$', ['pdc_receivable', 'modify'], ['pdc_payable', 'modify'], ['pdc_receivable', 'void'], ['pdc_payable', 'void']),
  r('POST', '^/api/banking/cheque-books$', ['cheque_books', 'add']),
  r('POST', '^/api/banking/reconciliations$', ['bank_reconciliation', 'add']),
  /* Inventory, Warehouses, Price Lists & Claims */
  r('POST', '^/api/inventory/adjustments$', ['stock_adjust_in', 'add'], ['stock_adjust_out', 'add']),
  r('POST', '^/api/inventory/warehouses$', ['warehouses', 'add']),
  r('PATCH', '^/api/inventory/warehouses/[^/]+$', ['warehouses', 'modify']),
  r('POST', '^/api/inventory/transfers$', ['stock_transfers', 'add']),
  r('POST', '^/api/inventory/uoms$', ['uoms', 'add']),
  r('POST', '^/api/inventory/products/[^/]+/uoms$', ['product_uoms', 'add']),
  r('POST', '^/api/inventory/price-lists$', ['products', 'modify']),
  r('PATCH', '^/api/inventory/price-lists/[^/]+$', ['products', 'modify']),
  r('PUT', '^/api/inventory/price-lists/[^/]+/(customers|rates)$', ['products', 'modify']),
  r('DELETE', '^/api/inventory/price-lists/[^/]+/rates/[^/]+$', ['products', 'modify']),
  r('POST', '^/api/claims$', ['customer_claims', 'add']),
  r('POST', '^/api/claims/settle-rma$', ['supplier_rma', 'approve']),
  r('POST', '^/api/claims/settle-quarantine-lot$', ['supplier_rma', 'approve']),
  /* Accounting & Ledger */
  r('POST', '^/api/accounting/accounts$', ['coa_nominals', 'add'], ['bank_accounts', 'add']),
  r('PATCH', '^/api/accounting/accounts/[^/]+$', ['coa_nominals', 'modify'], ['bank_accounts', 'modify']),
  r('POST', '^/api/accounting/journals$', ['manual_journals', 'add']),
  r('POST', '^/api/accounting/journals/[^/]+/reverse$', ['journal_reversals', 'add']),
  /* Masters & POS */
  r('POST', '^/api/masters/customers$', ['customers', 'add']),
  r('PATCH', '^/api/masters/customers/[^/]+$', ['customers', 'modify']),
  r('POST', '^/api/masters/suppliers$', ['suppliers', 'add']),
  r('PATCH', '^/api/masters/suppliers/[^/]+$', ['suppliers', 'modify']),
  r('POST', '^/api/masters/products$', ['products', 'add']),
  r('PATCH', '^/api/masters/products/[^/]+$', ['products', 'modify']),
  r('POST', '^/api/masters/business-units$', ['divisions', 'add']),
  r('PATCH', '^/api/masters/business-units/[^/]+$', ['divisions', 'modify']),
  r('POST', '^/api/masters/categories$', ['categories', 'add']),
  r('POST', '^/api/masters/categories/split-flat$', ['categories', 'modify']),
  r('PATCH', '^/api/masters/categories/[^/]+$', ['categories', 'modify']),
  r('POST', '^/api/pos/checkout$', ['pos_counter', 'add']),
  /* Governance, Tasks & Settings */
  r('POST', '^/api/governance/approvals$', ['approvals_config', 'add']),
  r('POST', '^/api/governance/approvals/[^/]+/decide$', ['approvals_config', 'modify']),
  r('POST', '^/api/governance/tasks$', ['task_center', 'add']),
  r('PATCH', '^/api/governance/tasks/[^/]+$', ['task_center', 'modify']),
  r('DELETE', '^/api/governance/tasks/[^/]+$', ['task_center', 'delete']),
  r('POST', '^/api/governance/(roles|members)$', ['roles_rbac', 'add']),
  r('PUT', '^/api/governance/roles/[^/]+/permissions$', ['roles_rbac', 'modify']),
  r('PATCH', '^/api/governance/(roles|members)/', ['roles_rbac', 'modify']),
  r('DELETE', '^/api/governance/roles/[^/]+$', ['roles_rbac', 'delete']),
  r('PUT', '^/api/settings/smart$', ['org_profile', 'modify']),
  r('PATCH', '^/api/settings/organization$', ['org_profile', 'modify']),
  r('POST', '^/api/organization/branches$', ['branches', 'add']),
  r('PATCH', '^/api/organization/branches/[^/]+$', ['branches', 'modify']),
  /* Tax, FX, Fixed Assets, Projects, Workforce, Recurring, Manufacturing, Platform */
  r('POST', '^/api/tax/rates$', ['tax_rates', 'add']),
  r('PATCH', '^/api/tax/rates/[^/]+$', ['tax_rates', 'modify']),
  r('POST', '^/api/tax/wht-payments$', ['wht_remittances', 'add']),
  r('POST', '^/api/tax/fiscal-outbox/enqueue$', ['sales_invoices', 'add']),
  r('POST', '^/api/fx/rates$', ['currencies_fx', 'add']),
  r('POST', '^/api/fx/revalue$', ['fx_revaluation', 'add']),
  r('POST', '^/api/fx/revalue-month-end$', ['fx_revaluation', 'add']),
  r('POST', '^/api/fixed-assets$', ['asset_register', 'add']),
  r('POST', '^/api/fixed-assets/depreciation/run$', ['depreciation_runs', 'add']),
  r('POST', '^/api/fixed-assets/[^/]+/dispose$', ['asset_disposals', 'add']),
  r('POST', '^/api/projects-budgets/projects$', ['project_master', 'add']),
  r('PATCH', '^/api/projects-budgets/projects/[^/]+/status$', ['project_master', 'modify']),
  r('POST', '^/api/projects-budgets/budgets$', ['budget_plans', 'add']),
  r('POST', '^/api/workforce/employees$', ['employees', 'add']),
  r('PATCH', '^/api/workforce/employees/[^/]+$', ['employees', 'modify']),
  r('POST', '^/api/workforce/targets$', ['sales_targets', 'add']),
  r('POST', '^/api/workforce/commissions/', ['commissions', 'add']),
  r('POST', '^/api/recurring/templates$', ['recurring_templates', 'add']),
  r('POST', '^/api/recurring/templates/[^/]+/execute$', ['recurring_templates', 'add']),
  r('POST', '^/api/recurring/run-due$', ['recurring_templates', 'add'], ['missed_recurrence', 'add']),
  r('PATCH', '^/api/recurring/templates/[^/]+/status$', ['recurring_templates', 'modify']),
  r('POST', '^/api/manufacturing/boms$', ['boms', 'add']),
  r('POST', '^/api/manufacturing/assembly-jobs$', ['assembly_jobs', 'add']),
  r('POST', '^/api/manufacturing/landed-costs$', ['landed_cost_vouchers', 'add']),
  r('POST', '^/api/manufacturing/lcs$', ['lc_register', 'add']),
  r('POST', '^/api/manufacturing/lcs/[^/]+/fund-margin$', ['lc_margins', 'add'], ['lc_register', 'modify']),
  r('POST', '^/api/manufacturing/lcs/[^/]+/(cancel|settle|utilize)$', ['lc_register', 'modify']),
  r('POST', '^/api/platform/(plan|addons)$', ['saas_billing', 'modify']),
  r('POST', '^/api/platform/integrations$', ['api_keys', 'add'], ['shopify_sync', 'modify']),
  r('POST', '^/api/platform/import$', ['data_migration', 'import']),
  r('POST', '^/api/platform/messages$', ['whatsapp_reminders', 'add']),
];

export function isWriteRouteCovered(method: string, path: string): boolean {
  const upper = method.toUpperCase();

  if (!STATE_CHANGING.has(upper)) {
    return true;
  }

  if (EXEMPT_EXACT.has(`${upper}:${path}`) || EXEMPT_PREFIXES.some((p) => path.startsWith(p))) {
    return true;
  }

  return WRITE_ROUTE_RULES.some((item) => item.method === upper && item.pattern.test(path));
}

export function enforceRoutePermissions(): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    const method = c.req.method;
    const path = c.req.path;

    if (!STATE_CHANGING.has(method) || c.get('isOrgAdmin')) {
      await next();

      return;
    }

    if (EXEMPT_EXACT.has(`${method}:${path}`) || EXEMPT_PREFIXES.some((p) => path.startsWith(p))) {
      await next();

      return;
    }

    const perms = c.get('permissions');

    if (perms === undefined) {
      await next();

      return;
    }

    const rule = WRITE_ROUTE_RULES.find((item) => item.method === method && item.pattern.test(path));

    if (!rule) {
      throw new ForbiddenError(`Role permissions do not allow ${method} ${path}`);
    }

    const granted = rule.anyOf.some(([res, act]) => (perms[res] ?? []).includes(act));

    if (!granted) {
      const needed = rule.anyOf.map(([res, act]) => `${res}:${act}`).join(' or ');

      throw new ForbiddenError(`Permission "${needed}" is required for this operation`);
    }

    c.set('permissionAuthorized', true);
    await next();
  };
}
