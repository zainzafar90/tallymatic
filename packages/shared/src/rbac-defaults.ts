import type { RbacAction } from './enums.js';
import { RBAC_PERMISSION_CATALOG } from './rbac-matrix.js';

export interface RolePermissionTemplateRow {
  permissionGroup: string;
  resourceKey: string;
  actions: RbacAction[];
}

const VIEW_ONLY: RbacAction[] = ['view'];
const READ_RPT: RbacAction[] = ['view', 'export', 'print'];
const MANAGER_WRITE_RESOURCES = new Set([
  'roles_rbac', 'user_policies', 'org_profile', 'branches', 'manual_journals',
  'journal_reversals', 'bank_accounts', 'bank_reconciliation', 'supplier_bills',
  'supplier_payments', 'stock_adjust_in', 'stock_adjust_out', 'warehouses', 'products',
]);
const MANAGER_ACTIONS = new Set(['approve', 'void', 'delete', 'finish']);

const ACCOUNTANT_GROUPS = new Set(['bank', 'business_units', 'fixed_assets', 'budget', 'projects']);
const ACCOUNTANT_EXTRAS = new Set([
  'coa_nominals', 'tax_rates', 'tax_regions', 'currencies_fx', 'fx_revaluation', 'audit_log',
  'manual_journals', 'journal_reversals', 'trial_balance', 'cash_accounting', 'analytical_reports',
  'general_reports', 'excel_exports', 'stock_revaluation', 'gl_daybook', 'combined_statements',
  'cost_visibility', 'tax_return_export', 'wht_remittances', 'iris_annex_j', 'iris_annex_h1',
  'purchase_reports', 'sales_reports', 'inventory_reports', 'recurring_templates', 'missed_recurrence',
]);
const CASHIER_SCOPES: Record<string, RbacAction[]> = {
  customers: ['view', 'add', 'modify'],
  sales_quotations: ['view', 'add', 'print'],
  sales_orders: ['view', 'add', 'print'],
  gdn: ['view', 'add', 'print'],
  sales_invoices: ['view', 'add', 'print'],
  pos_counter: ['view', 'add', 'print'],
  sales_credits: ['view', 'add', 'print'],
  tranche_receipts: ['view', 'add', 'print'],
  customer_claims: ['view', 'add', 'print'],
  shelf_alerts: ['view'],
  products: ['view'],
  barcode_labels: ['view', 'print'],
  task_center: ['view', 'add', 'modify'],
};
const STORE_GROUPS = new Set(['purchases', 'inventory', 'claims_rma', 'assembly', 'landed_cost', 'letter_of_credit', 'vehicles']);

function clipActions(allowed: RbacAction[], desired: RbacAction[]): RbacAction[] {
  const set = new Set(allowed);

  return desired.filter((a) => set.has(a));
}

export function getDefaultRolePermissions(roleName: string): RolePermissionTemplateRow[] {
  const key = roleName.trim().toLowerCase();

  if (key === 'organization owner' || key === 'owner' || key === 'admin') {
    return RBAC_PERMISSION_CATALOG.map((s) => ({
      permissionGroup: s.group,
      resourceKey: s.resourceKey,
      actions: [...s.actions],
    }));
  }

  if (key === 'accountant') {
    const out: RolePermissionTemplateRow[] = [];

    for (const s of RBAC_PERMISSION_CATALOG) {
      if (ACCOUNTANT_GROUPS.has(s.group) || ACCOUNTANT_EXTRAS.has(s.resourceKey)) {
        out.push({ permissionGroup: s.group, resourceKey: s.resourceKey, actions: [...s.actions] });
      } else if (s.resourceKey === 'tranche_receipts' || s.resourceKey === 'supplier_payments') {
        out.push({ permissionGroup: s.group, resourceKey: s.resourceKey, actions: clipActions(s.actions, ['view', 'add', 'print']) });
      } else if (s.resourceKey === 'task_center') {
        out.push({ permissionGroup: s.group, resourceKey: s.resourceKey, actions: clipActions(s.actions, ['view', 'add', 'modify']) });
      } else {
        const read = clipActions(s.actions, ['view', 'print', 'export']);

        if (read.length > 0) {
          out.push({ permissionGroup: s.group, resourceKey: s.resourceKey, actions: read });
        }
      }
    }

    return out;
  }

  if (key === 'counter cashier' || key === 'cashier' || key === 'clerk') {
    return RBAC_PERMISSION_CATALOG.flatMap((s) => {
      const desired = CASHIER_SCOPES[s.resourceKey];

      if (!desired) {
        return [];
      }

      const actions = clipActions(s.actions, desired);

      return actions.length > 0 ? [{ permissionGroup: s.group, resourceKey: s.resourceKey, actions }] : [];
    });
  }

  if (key === 'store / inventory manager' || key === 'inventory manager') {
    const out: RolePermissionTemplateRow[] = [];

    for (const s of RBAC_PERMISSION_CATALOG) {
      if (STORE_GROUPS.has(s.group)) {
        out.push({ permissionGroup: s.group, resourceKey: s.resourceKey, actions: [...s.actions] });
      } else if (s.resourceKey === 'gdn' || s.resourceKey === 'task_center') {
        out.push({ permissionGroup: s.group, resourceKey: s.resourceKey, actions: clipActions(s.actions, ['view', 'add', 'modify', 'print']) });
      } else if (s.resourceKey === 'customers' || s.resourceKey === 'sales_orders') {
        out.push({ permissionGroup: s.group, resourceKey: s.resourceKey, actions: clipActions(s.actions, VIEW_ONLY) });
      }
    }

    return out;
  }

  if (key === 'viewer / auditor' || key === 'viewer') {
    return RBAC_PERMISSION_CATALOG.flatMap((s) => {
      const actions = clipActions(s.actions, READ_RPT);

      return actions.length > 0 ? [{ permissionGroup: s.group, resourceKey: s.resourceKey, actions }] : [];
    });
  }

  return [];
}

export function inferRoleFromPermissions(permissions: Record<string, string[]>): {
  actorRole: 'manager' | 'clerk' | 'viewer';
  canOverrideWarranty: boolean;
} {
  const canOverrideWarranty = (permissions.warranty_override ?? []).includes('approve');
  let hasWrite = false;

  for (const [resourceKey, actions] of Object.entries(permissions)) {
    for (const act of actions) {
      if (MANAGER_ACTIONS.has(act)) {
        return { actorRole: 'manager', canOverrideWarranty };
      }

      if ((act === 'add' || act === 'modify') && MANAGER_WRITE_RESOURCES.has(resourceKey)) {
        return { actorRole: 'manager', canOverrideWarranty };
      }

      if (act === 'add' || act === 'modify' || act === 'import') {
        hasWrite = true;
      }
    }
  }

  return { actorRole: hasWrite ? 'clerk' : 'viewer', canOverrideWarranty };
}
