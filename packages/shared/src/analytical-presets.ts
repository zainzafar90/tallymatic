export const ANALYTICAL_MEASURES = [
  'sales', 'purchases', 'amount', 'tax', 'discount', 'collected', 'balance', 'quantity', 'rate',
  'ordered', 'fulfilled', 'billed', 'settled', 'cash', 'wht', 'unallocated', 'debit', 'credit', 'net',
] as const;

export type AnalyticalMeasure = typeof ANALYTICAL_MEASURES[number];

type Source = 'sales' | 'purchases' | 'receipts' | 'payments' | 'salesOrders' | 'purchaseOrders'
  | 'salesReceipts' | 'billsPayments' | 'trade' | 'billNominals' | 'bank' | 'bankPayments'
  | 'bankReceipts' | 'nominal' | 'expenses' | 'profit' | 'projectProfit';

export interface AnalyticalPreset {
  variant: string;
  label: string;
  paired?: boolean;
  source: Source;
  group: 'party' | 'product' | 'partyProduct' | 'nominal' | 'partyNominal';
  measures: readonly [AnalyticalMeasure, AnalyticalMeasure, ...AnalyticalMeasure[]];
}

const salesLines = ['amount', 'quantity', 'rate', 'tax', 'discount'] as const;
const purchases = ['amount', 'quantity', 'rate'] as const;
const orders = ['amount', 'ordered', 'fulfilled', 'billed'] as const;
const settlements = ['settled', 'cash', 'wht', 'unallocated'] as const;
const debits = ['debit', 'credit', 'net'] as const;
const combined = ['amount', 'settled', 'cash', 'wht'] as const;

export const ANALYTICAL_PRESETS: AnalyticalPreset[] = [
  { variant: 'sales_pivot', label: 'Sales Data (12-Month Pivot)', source: 'sales', group: 'party', measures: ['amount', 'collected', 'tax', 'discount', 'balance'] },
  { variant: 'bills_pivot', label: 'Bills Data (12-Month Pivot)', source: 'purchases', group: 'party', measures: ['amount', 'tax', 'balance'] },
  { variant: 'sales_products_pivot', label: 'Sales by Product', source: 'sales', group: 'product', measures: salesLines },
  { variant: 'sales_customer_products_pivot', label: 'Product Sales by Customer', source: 'sales', group: 'partyProduct', measures: salesLines },
  { variant: 'receipts_pivot', label: 'Sales Receipts by Customer', source: 'receipts', group: 'party', measures: settlements },
  { variant: 'sales_receipts_pivot', label: 'Customer Sales and Receipts', source: 'salesReceipts', paired: true, group: 'party', measures: combined },
  { variant: 'sales_orders_pivot', label: 'Sales Orders by Customer', source: 'salesOrders', group: 'party', measures: [...orders, 'discount', 'tax'] },
  { variant: 'sales_orders_products_pivot', label: 'Sales Orders by Product', source: 'salesOrders', group: 'product', measures: [...orders, 'rate', 'discount', 'tax'] },
  { variant: 'sales_orders_customer_products_pivot', label: 'Sales Order Products by Customer', source: 'salesOrders', group: 'partyProduct', measures: [...orders, 'rate', 'discount', 'tax'] },
  { variant: 'bills_products_pivot', label: 'Purchases by Product', source: 'purchases', group: 'product', measures: purchases },
  { variant: 'bills_supplier_products_pivot', label: 'Product Purchases by Supplier', source: 'purchases', group: 'partyProduct', measures: purchases },
  { variant: 'bills_nominals_pivot', label: 'Supplier Bills by Nominal', source: 'billNominals', group: 'nominal', measures: debits },
  { variant: 'bills_supplier_nominals_pivot', label: 'Bill Nominals by Supplier', source: 'billNominals', group: 'partyNominal', measures: debits },
  { variant: 'payments_pivot', label: 'Bill Payments by Supplier', source: 'payments', group: 'party', measures: settlements },
  { variant: 'bills_payments_pivot', label: 'Supplier Bills and Payments', source: 'billsPayments', paired: true, group: 'party', measures: combined },
  { variant: 'purchase_orders_pivot', label: 'Purchase Orders by Supplier', source: 'purchaseOrders', group: 'party', measures: orders },
  { variant: 'purchase_orders_products_pivot', label: 'Purchase Orders by Product', source: 'purchaseOrders', group: 'product', measures: [...orders, 'rate'] },
  { variant: 'purchase_orders_supplier_products_pivot', label: 'Purchase Order Products by Supplier', source: 'purchaseOrders', group: 'partyProduct', measures: [...orders, 'rate'] },
  { variant: 'trade_products_pivot', label: 'Product Purchases and Sales', source: 'trade', paired: true, group: 'product', measures: ['sales', 'purchases'] },
  { variant: 'bank_pivot', label: 'Bank Receipts and Payments', source: 'bank', group: 'nominal', measures: debits },
  { variant: 'bank_payments_pivot', label: 'Bank Payment Vouchers by Nominal', source: 'bankPayments', group: 'nominal', measures: debits },
  { variant: 'bank_receipts_pivot', label: 'Bank Receipt Vouchers by Nominal', source: 'bankReceipts', group: 'nominal', measures: ['credit', 'debit', 'net'] },
  { variant: 'nominal_pivot', label: 'Nominal Transactions', source: 'nominal', group: 'nominal', measures: debits },
  { variant: 'expenses_pivot', label: 'Expenses by Nominal', source: 'expenses', group: 'nominal', measures: ['net', 'debit', 'credit'] },
  { variant: 'profit_pivot', label: 'Profit and Loss by Nominal', source: 'profit', group: 'nominal', measures: ['net', 'debit', 'credit'] },
  { variant: 'project_profit_pivot', label: 'Project Profit and Loss by Nominal', source: 'projectProfit', group: 'nominal', measures: ['net', 'debit', 'credit'] },
];

const LEGACY_VARIANTS = { sales: 'sales_pivot', purchases: 'bills_pivot', bank: 'bank_pivot', nominal: 'nominal_pivot' };

export function analyticalPreset(presetName?: string, dataset: keyof typeof LEGACY_VARIANTS = 'sales') {
  const key = presetName?.trim().toLowerCase() ?? LEGACY_VARIANTS[dataset];

  return ANALYTICAL_PRESETS.find(p => p.variant === key || p.label.toLowerCase() === key);
}
