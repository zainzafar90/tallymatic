export type TrancheMode = 'pro_rata' | 'priority_waterfall' | 'manual';
export type ClaimResolutionKind = 'direct_swap' | 'invoice_credit' | 'partial_allowance';
export type ClaimSurplusMode = 'cross_offset_with_clearing' | 'unit_customer_credit' | 'cash_refund';
export type LotSeverity = 'expired' | 'critical_7d' | 'warning_15d' | 'watch_30d' | 'healthy';

export interface BusinessUnitSummary {
  id: string;
  code: string;
  name: string;
  colorHex: string;
  priorityRank: number;
  totalBilled: number;
  cashCollected: number;
  openReceivable: number;
  interUnitDue: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
}

export interface InvoiceLineView {
  id: string;
  productId: string;
  productName: string;
  businessUnitId: string;
  businessUnitName: string;
  lotCode: string | null;
  serialNumber?: string | null;
  qty: number;
  unitPrice: number;
  lineTotal: number;
  claimableQty?: number;
  claimUnitCredit?: number;
  claimExpiresAt: string | null;
  lotSupplierWarrantyUntil: string | null;
  warrantyWarning: string | null;
}

export interface UnitSliceView {
  businessUnitId: string;
  businessUnitName?: string;
  priorityRank: number;
  original: number;
  credited: number;
  paid: number;
  remaining: number;
  originalMinor?: string;
  creditedMinor?: string;
  paidMinor?: string;
  remainingMinor?: string;
}

export interface InvoiceView {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  reference?: string;
  total: number;
  paid: number;
  credited: number;
  balanceDue: number;
  status: string;
  fiscalStatus: string;
  lines: InvoiceLineView[];
  unitSlices: UnitSliceView[];
}

export interface ReceiptView {
  id: string;
  voucherNo: string;
  invoiceId?: string;
  paymentDate: string;
  paymentMode: string;
  allocationMode: TrancheMode;
  cashAmount: number;
  whtAmount: number;
  totalSettled: number;
  unallocated: number;
  allocations: Array<{
    invoiceId: string;
    businessUnitId: string;
    businessUnitName: string;
    allocated: number;
  }>;
  notes?: string;
}

export interface CustomerClaimSummary {
  id: string;
  claimNumber: string;
  claimDate: string;
  productName: string;
  businessUnitName: string;
  resolution: string;
  approvedAmount: number;
  eligibilityStatus: string;
  supplierRmaStatus: string;
  interUnitClearings: Array<{ fromUnitName: string; toUnitName: string; amount: number }>;
  reason: string;
}

export interface CustomerKhataView {
  id: string;
  accountNumber: string;
  businessName: string;
  phone: string;
  liveKhataToken: string;
  openReceivable: number;
  totalBilled: number;
  totalCollected: number;
  unallocatedCredit: number;
  openByUnit: Array<{ unitId: string; unitName: string; colorHex: string; remaining: number }>;
  invoices: InvoiceView[];
  receipts: ReceiptView[];
  claims: CustomerClaimSummary[];
}

export interface ProductLotOption {
  id: string;
  lotCode: string;
  serialNumber?: string | null;
  qtyRemaining: number;
  supplierWarrantyUntil: string | null;
  shelfExpiryDate: string | null;
  severity: LotSeverity;
  daysRemaining: number | null;
}

export interface ProductOption {
  id: string;
  code: string;
  name: string;
  businessUnitId: string;
  salePrice: number;
  purchaseCost: number;
  stockOnHand: number;
  warrantyCapPolicy: string;
  defaultCustomerWarrantyDays: number | null;
  defaultSupplierWarrantyDays: number | null;
  lots: ProductLotOption[];
}

export interface PartyTimelineRow {
  journalId: string;
  date: string;
  docType: string;
  details: string;
  notes?: string;
  voucherNo: string;
  debit: number;
  credit: number;
  balance: number;
  balanceMinor: string;
}

export interface PartyTimelineResponse {
  fromDate?: string | null;
  toDate?: string | null;
  limit?: number | null;
  totalCount?: number;
  hasMore?: boolean;
  broughtForward: number;
  broughtForwardMinor?: string;
  closingBalance: number;
  rows: PartyTimelineRow[];
}

export interface KhataOverviewResponse {
  totalCustomers?: number;
  org: {
    id: string;
    name: string;
    baseCurrency: string;
    fiscalMode: string;
    planCode: string;
    businessUnitLabel: string;
    trancheDefaultMode: string;
  };
  today: string;
  summary: {
    youWillGet: number;
    cashCollected: number;
    activeClaims: number;
    atRiskLots: number;
  };
  businessUnits: BusinessUnitSummary[];
  customers: CustomerKhataView[];
  products: ProductOption[];
}
