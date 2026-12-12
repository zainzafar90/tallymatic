import { CLAIM_RESOLUTIONS, CLAIM_STATUSES, JOURNAL_STATUSES, PDC_STATUSES } from '../enums.js';
import { octalImportSchema } from '../sales-pipeline-integrations-schemas.js';

type ValueKeyTable = Record<string, string>;

const REPORT_STATUSES = [
  ...JOURNAL_STATUSES, ...CLAIM_STATUSES, ...PDC_STATUSES,
  'partially_paid', 'paid', 'ordered', 'dispatched', 'completed', 'fulfilled', 'in_progress', 'partially_fulfilled',
  'voided', 'overbilled', 'invoiced', 'cancelled', 'active', 'inactive', 'open', 'margin_funded', 'utilized',
  'awaiting_acceptance', 'review_rejected', 'customer_declined', 'accepted',
  'allocated', 'on_hold', 'fully_depreciated', 'disposed',
];
const SHELF_RISKS = ['expired', 'critical_7d', 'warning_15d', 'watch_30d', 'healthy'];
const CLEARING_REASONS = [
  'void_reversal', 'shared_till_supplier_payout', 'supplier_credit_cross_offset', 'receipt_refund_clearing',
  'sales_credit_refund_clearing', 'contra_cross_unit_offset', 'shared_till_collection', 'credit_offset_reclass',
  'late_claim_cross_offset', 'claim_refund_clearing',
];
const AUDIT_EVENTS = [
  'post', 'create', 'update', 'void', 'refund', 'delete', 'transfer', 'settle', 'reverse', 'request_approval', 'refund_consume',
  'notify', 'import', 'dispose', 'dispatch', 'convert', 'approve', 'reject', 'present', 'clear', 'bounce', 'stop',
];
const AUDIT_ENTITIES = [
  ...octalImportSchema.shape.entityType.options,
  'account', 'assembly_job', 'bank_reconciliation', 'bank_transfer', 'bom', 'budget', 'cash_voucher', 'claim',
  'commission_payout', 'contra_payment', 'employee', 'exchange_rate', 'fixed_asset', 'fulfillment_note', 'fx_revaluation',
  'integration_config', 'journal_entry', 'landed_cost', 'letter_of_credit', 'org_addon', 'org_member_policy',
  'org_smart_settings', 'org_subscription', 'organization', 'outbound_message', 'post_dated_cheque', 'price_list',
  'price_list_customers', 'price_list_rates', 'project', 'purchase_order', 'quarantine_lot_rma', 'recurring_template', 'role', 'role_permissions',
  'sales_credit', 'sales_invoice', 'sales_order', 'sales_quotation', 'sales_receipt', 'receipt_batch', 'sales_target', 'stock_adjustment',
  'stock_transfer', 'supplier_bill', 'supplier_credit', 'supplier_payment', 'supplier_rma', 'task', 'tax_rate', 'uom',
  'warehouse', 'wht_remittance',
];

export const GENERATED_VALUE_CODES = ['shop_cashbox', 'direct_claim', 'unassigned_lot', 'uncategorized'] as const;

export type GeneratedValueCode = (typeof GENERATED_VALUE_CODES)[number];

function enumTable(group: string, raws: readonly string[]): ValueKeyTable {
  return Object.fromEntries(raws.map((raw) => [raw, `${group}.${raw}`]));
}

export const COLUMN_VALUE_KEYS: Record<string, ValueKeyTable> = {
  section: { Income: 'income', Expense: 'expense' },
  group: { ASSET: 'asset', LIABILITY: 'liability', EQUITY: 'equity' },
  category: { income: 'income', expense: 'expense', asset: 'asset', liability: 'liability', equity: 'equity' },
  admin: { Yes: 'yes', No: 'no' },
  fixedSaleRate: { Yes: 'yes', No: 'no' },
  fixedDiscount: { Yes: 'yes', No: 'no' },
  overrideDiscounts: { Yes: 'yes', No: 'no' },
  nonFiler: { Yes: 'yes', No: 'no' },
  stream: {
    'Output GST Reversal (SC)': 'output_gst_reversal_sc',
    'Output GST (Sales)': 'output_gst_sales',
    'Input GST Reversal (VC)': 'input_gst_reversal_vc',
    'Input GST (Purchases)': 'input_gst_purchases',
  },
  side: { 'Supplier WHT (VPW)': 'supplier_wht_vpw', 'Customer WHT (SR)': 'customer_wht_sr' },
  direction: { 'Customer PDC (In)': 'customer_pdc_in', 'Supplier PDC (Out)': 'supplier_pdc_out' },
  role: { Customer: 'role.customer', Supplier: 'role.supplier' },
  filerStatus: { Filer: 'filer.filer', 'Non-Filer': 'filer.non_filer' },
  status: enumTable('status', REPORT_STATUSES),
  resolution: enumTable('resolution', CLAIM_RESOLUTIONS),
  risk: enumTable('risk', SHELF_RISKS),
  reason: enumTable('reason', CLEARING_REASONS),
  method: enumTable('method', ['slm', 'wdv']),
  eventType: enumTable('event', AUDIT_EVENTS),
  entityType: enumTable('entity', AUDIT_ENTITIES),
};

export const VARIANT_COLUMN_VALUE_KEYS: Record<string, Record<string, ValueKeyTable>> = {
  landed_cost: { party: enumTable('allocation', ['by_value', 'by_qty']) },
  audit_log: { actor: { system: 'actor.system' } },
};

const GENERATED_VALUE_KEYS = enumTable('generated', GENERATED_VALUE_CODES);

export const SYNTHETIC_ROW_VALUE_KEYS: Record<string, { variant: string; column: string; valueKey: string }> = {
  'CY-PNL': { variant: 'balance_sheet', column: 'account', valueKey: 'current_period_net_profit' },
};

export const TOTAL_VALUE_KEYS: Record<string, ValueKeyTable> = {
  balanced: { Yes: 'yes', No: 'no', Balanced: 'balanced', Unbalanced: 'unbalanced' },
};

function pick(table: ValueKeyTable | undefined, raw: string): string | undefined {
  return table && Object.hasOwn(table, raw) ? table[raw] : undefined;
}

/* Hidden row field marking a generated fallback label */
export function generatedValueField(columnKey: string): string {
  return `${columnKey}ValueCode`;
}

export function generatedValueKey(code: string): string | undefined {
  return pick(GENERATED_VALUE_KEYS, code);
}

export function reportValueKey(variant: string, columnKey: string, raw: string): string | undefined {
  return pick(VARIANT_COLUMN_VALUE_KEYS[variant]?.[columnKey], raw) ?? pick(COLUMN_VALUE_KEYS[columnKey], raw);
}

export function reportValueCatalogKeys(): string[] {
  const tables = [
    ...Object.values(COLUMN_VALUE_KEYS),
    ...Object.values(VARIANT_COLUMN_VALUE_KEYS).flatMap((byColumn) => Object.values(byColumn)),
    ...Object.values(TOTAL_VALUE_KEYS),
    GENERATED_VALUE_KEYS,
  ];
  const synthetic = Object.values(SYNTHETIC_ROW_VALUE_KEYS).map((row) => row.valueKey);

  return [...new Set([...tables.flatMap((table) => Object.values(table)), ...synthetic])];
}
