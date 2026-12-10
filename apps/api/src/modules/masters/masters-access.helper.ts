import { ForbiddenError } from '../../infra/errors.js';
import { hasActorPermission, type ActorRole } from '../../infra/tenant-context.js';

export interface MastersActorContext {
  actorId?: string;
  actorRole: ActorRole;
  isOrgAdmin?: boolean;
  hideCostAndMargin?: boolean;
  permissions?: Record<string, string[]>;
}

const CUSTOMER_READ_RESOURCES = [
  'customers', 'sales_quotations', 'sales_orders', 'gdn', 'sales_invoices', 'pos_counter',
  'sales_credits', 'tranche_receipts', 'customer_refunds', 'combined_statements',
  'customer_claims', 'sales_reports', 'recurring_templates',
] as const;

const SUPPLIER_READ_RESOURCES = [
  'suppliers', 'purchase_orders', 'grn', 'supplier_bills', 'supplier_credits',
  'supplier_payments', 'supplier_rma', 'landed_cost_vouchers', 'lc_register',
  'purchase_reports', 'recurring_templates',
] as const;

const PRODUCT_READ_RESOURCES = [
  'products', 'categories', 'uoms', 'product_uoms', 'warehouses', 'opening_stock',
  'stock_adjust_in', 'stock_adjust_out', 'stock_transfers', 'stock_lots', 'barcode_labels',
  'inventory_reports', 'boms', 'assembly_jobs', 'purchase_orders', 'grn', 'supplier_bills',
  'supplier_credits', 'sales_quotations', 'sales_orders', 'gdn', 'sales_invoices',
  'pos_counter', 'sales_credits', 'customer_claims', 'shelf_alerts', 'supplier_rma',
] as const;

const UNIT_READ_RESOURCES = [
  'divisions', 'division_cashboxes', 'division_pnl', 'division_aging', 'products',
  'sales_invoices', 'pos_counter', 'supplier_bills', 'purchase_orders',
  'general_reports', 'trial_balance',
] as const;

const BANK_VIEW_RESOURCES = [
  'bank_accounts', 'bank_transfers', 'expense_vouchers', 'other_receipts', 'pdc_receivable',
  'pdc_payable', 'contra_payments', 'bank_reconciliation', 'cheque_books', 'bank_reports',
  'tranche_receipts', 'customer_refunds', 'supplier_payments', 'pos_counter',
  'division_cashboxes',
] as const;

const BANK_ADD_RESOURCES = [
  'sales_invoices', 'supplier_bills', 'asset_register', 'asset_disposals',
] as const;

function hasAnyRead(actor: MastersActorContext | undefined, resources: readonly string[]): boolean {
  return resources.some((key) => hasActorPermission(actor, key, 'view') || hasActorPermission(actor, key, 'add'));
}

export function canReadCustomers(actor: MastersActorContext | undefined): boolean {
  return hasAnyRead(actor, CUSTOMER_READ_RESOURCES);
}

export function canReadSuppliers(actor: MastersActorContext | undefined): boolean {
  return hasAnyRead(actor, SUPPLIER_READ_RESOURCES);
}

export function canReadProducts(actor: MastersActorContext | undefined): boolean {
  return hasAnyRead(actor, PRODUCT_READ_RESOURCES);
}

export function canReadUnits(actor: MastersActorContext | undefined): boolean {
  return hasAnyRead(actor, UNIT_READ_RESOURCES);
}

export function canReadBanks(actor: MastersActorContext | undefined): boolean {
  return (
    hasAnyRead(actor, BANK_VIEW_RESOURCES) ||
    BANK_ADD_RESOURCES.some((key) => hasActorPermission(actor, key, 'add'))
  );
}

const SEARCH_CHECKERS: Record<'products' | 'customers' | 'suppliers', (actor: MastersActorContext | undefined) => boolean> = {
  customers: canReadCustomers,
  suppliers: canReadSuppliers,
  products: canReadProducts,
};

export function assertMastersSearchAccess(
  actor: MastersActorContext | undefined,
  type: 'products' | 'customers' | 'suppliers'
): void {
  if (!SEARCH_CHECKERS[type](actor)) {
    throw new ForbiddenError(`Permission to view "${type}" is required for this operation`);
  }
}

export function assertMastersReadAccess(
  actor: MastersActorContext | undefined,
  entity?: 'products' | 'customers' | 'suppliers'
): void {
  if (entity) {
    assertMastersSearchAccess(actor, entity);

    return;
  }

  const anyAllowed =
    canReadCustomers(actor) ||
    canReadSuppliers(actor) ||
    canReadProducts(actor) ||
    canReadUnits(actor) ||
    canReadBanks(actor);

  if (!anyAllowed) {
    throw new ForbiddenError('Permission to view master data is required for this operation');
  }
}
