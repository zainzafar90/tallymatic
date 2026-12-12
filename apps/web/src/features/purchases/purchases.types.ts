export interface PurchasesSupplierDto {
  id: string;
  accountNumber: string;
  businessName: string;
  phone: string | null;
  termDays: number;
  defaultSupplierWarrantyDays: number | null;
  balanceDueMinor: string;
  balanceDue: number;
  status: string;
}

export interface PurchaseOrderDto {
  id: string;
  poNumber: string;
  currencyCode: string;
  exchangeRate: string;
  supplierId: string;
  supplierName: string;
  orderDate: string;
  expectedDate: string | null;
  notes?: string;
  total: number;
  status: string;
  lines: Array<{
    id: string;
    productId: string;
    productName: string;
    isStock: boolean;
    unitCostMinor: string;
    qtyOrdered: number;
    qtyReceived: number;
    qtyBilled: number;
    unitCost: number;
  }>;
}

export interface SupplierBillDto {
  id: string;
  docType: string;
  origin?: string;
  billNumber: string;
  canPrintGoodsReceipt?: boolean;
  supplierId: string;
  supplierName: string;
  billDate: string;
  dueDate: string;
  currencyCode?: string;
  exchangeRate?: number;
  shipmentRef?: string | null;
  reference?: string;
  notes?: string;
  totalTxn?: number;
  balanceDueTxn?: number;
  total: number;
  paid: number;
  balanceDue: number;
  balanceDueMinor: string;
  status: string;
  slices: Array<{
    businessUnitId: string;
    unitCode: string;
    unitName: string;
    colorHex: string;
    remaining: number;
  }>;
}

export interface SupplierPaymentDto {
  id: string;
  docType: string;
  status?: string;
  voucherNo: string;
  supplierId: string;
  supplierName: string;
  paymentDate: string;
  paymentMode?: string;
  reference?: string;
  notes?: string;
  currencyCode?: string;
  exchangeRate?: number;
  cashAmountTxn?: number;
  realizedFxGainLoss?: number;
  cashAmount: number;
  whtAmount: number;
  totalSettled: number;
  unallocated: number;
}

export interface PurchasesOverviewDto {
  today: string;
  hideCostAndMargin?: boolean;
  totalBills?: number;
  totalOrders?: number;
  totalPayments?: number;
  summary: {
    totalPayables: number;
    totalPayablesMinor: string;
    totalPaid: number;
    openBills: number;
    openOrders: number;
  };
  suppliers: PurchasesSupplierDto[];
  purchaseOrders: PurchaseOrderDto[];
  bills: SupplierBillDto[];
  payments: SupplierPaymentDto[];
  products: Array<{
    id: string;
    code: string;
    name: string;
    defaultBusinessUnitId: string | null;
    purchaseCost: number;
    defaultShelfLifeDays: number | null;
    defaultSupplierWarrantyDays: number | null;
  }>;
  businessUnits: Array<{ id: string; code: string; name: string; colorHex: string }>;
  bankAccounts: Array<{ id: string; code: string; name: string; currencyCode?: string }>;
  expenseAccounts?: Array<{ id: string; code: string; name: string }>;
  fixedAssetAccounts?: Array<{ id: string; code: string; name: string }>;
  clearingAccountCode?: string;
}
