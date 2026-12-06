import type { WarrantyCapPolicy } from '@tallymatic/shared';

export function addDaysIso(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);

  dt.setUTCDate(dt.getUTCDate() + days);

  return dt.toISOString().slice(0, 10);
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const a = new Date(`${fromIso}T00:00:00Z`).getTime();
  const b = new Date(`${toIso}T00:00:00Z`).getTime();

  return Math.round((b - a) / 86_400_000);
}

export interface ProductWarrantyConfig {
  warrantyCapPolicy: WarrantyCapPolicy;
  defaultCustomerWarrantyDays: number | null;
  supplierWarrantyBufferDays: number;
}

export interface LotWarrantyClocks {
  lotId: string;
  lotCode: string;
  receivedDate: string;
  shelfExpiryDate: string | null;
  supplierWarrantyUntil: string | null;
}

export interface EffectiveSaleWarranty {
  claimExpiresAt: string | null;
  isCovered: boolean;
  wasCappedBySupplierShelfWarranty: boolean;
  supplierDaysRemainingAtSale: number | null;
  warningMessage: string | null;
}

export function computeEffectiveSaleWarranty(
  saleDate: string,
  productPolicy: ProductWarrantyConfig,
  lot: LotWarrantyClocks | null,
  customerWarrantyDaysOverride?: number
): EffectiveSaleWarranty {
  const customerDays = customerWarrantyDaysOverride ?? productPolicy.defaultCustomerWarrantyDays;
  const supplierDeadline = lot?.supplierWarrantyUntil ?? null;
  const supplierDaysRemaining = supplierDeadline ? diffDaysIso(saleDate, supplierDeadline) : null;

  if (productPolicy.warrantyCapPolicy === 'none' || customerDays === 0) {
    return {
      claimExpiresAt: null,
      isCovered: false,
      wasCappedBySupplierShelfWarranty: false,
      supplierDaysRemainingAtSale: supplierDaysRemaining,
      warningMessage: 'Product sold without warranty claim coverage.',
    };
  }

  if (productPolicy.warrantyCapPolicy === 'lot_fixed') {
    const fixed = lot?.supplierWarrantyUntil ?? lot?.shelfExpiryDate ?? null;
    const isCovered = fixed !== null && fixed >= saleDate;

    return {
      claimExpiresAt: isCovered ? fixed : null,
      isCovered,
      wasCappedBySupplierShelfWarranty: true,
      supplierDaysRemainingAtSale: supplierDaysRemaining,
      warningMessage: isCovered
        ? null
        : 'Lot warranty/expiry date has already passed — sell as no-claim clearance.',
    };
  }

  const nominalExpiry =
    customerDays !== null && customerDays > 0 ? addDaysIso(saleDate, customerDays) : null;

  if (productPolicy.warrantyCapPolicy === 'sale_relative' || !supplierDeadline) {
    return {
      claimExpiresAt: nominalExpiry,
      isCovered: nominalExpiry !== null,
      wasCappedBySupplierShelfWarranty: false,
      supplierDaysRemainingAtSale: supplierDaysRemaining,
      warningMessage:
        supplierDaysRemaining !== null && supplierDaysRemaining < 0
          ? 'Supplier shelf-warranty has expired; shop bears any customer warranty claim.'
          : null,
    };
  }

  const bufferedSupplierLimit = addDaysIso(supplierDeadline, -productPolicy.supplierWarrantyBufferDays);

  if (bufferedSupplierLimit < saleDate) {
    return {
      claimExpiresAt: null,
      isCovered: false,
      wasCappedBySupplierShelfWarranty: true,
      supplierDaysRemainingAtSale: supplierDaysRemaining,
      warningMessage: `Supplier shelf-warranty on lot ${lot?.lotCode} expired on ${supplierDeadline}. Sell as clearance / no-claim or pick a newer lot.`,
    };
  }

  if (!nominalExpiry || bufferedSupplierLimit < nominalExpiry) {
    const daysLeft = diffDaysIso(saleDate, bufferedSupplierLimit);

    return {
      claimExpiresAt: bufferedSupplierLimit,
      isCovered: true,
      wasCappedBySupplierShelfWarranty: true,
      supplierDaysRemainingAtSale: supplierDaysRemaining,
      warningMessage: `Customer warranty capped to ${bufferedSupplierLimit} (${daysLeft}d left) due to lot ${lot?.lotCode} supplier shelf-warranty deadline (${supplierDeadline}).`,
    };
  }

  return {
    claimExpiresAt: nominalExpiry,
    isCovered: true,
    wasCappedBySupplierShelfWarranty: false,
    supplierDaysRemainingAtSale: supplierDaysRemaining,
    warningMessage: null,
  };
}

export interface ClaimEligibilityCheck {
  customerWarrantyValid: boolean;
  supplierRmaRecoverable: boolean;
  customerDaysRemaining: number | null;
  supplierDaysRemaining: number | null;
  status: 'valid_recoverable' | 'valid_shop_bears_loss' | 'expired_requires_override';
  summary: string;
}

export function evaluateClaimEligibility(
  claimDate: string,
  customerClaimExpiresAt: string | null,
  lotSupplierWarrantyUntil: string | null
): ClaimEligibilityCheck {
  const custDays = customerClaimExpiresAt ? diffDaysIso(claimDate, customerClaimExpiresAt) : null;
  const supDays = lotSupplierWarrantyUntil ? diffDaysIso(claimDate, lotSupplierWarrantyUntil) : null;

  const customerWarrantyValid = custDays !== null && custDays >= 0;
  const supplierRmaRecoverable = supDays !== null && supDays >= 0;

  if (!customerWarrantyValid) {
    return {
      customerWarrantyValid: false,
      supplierRmaRecoverable,
      customerDaysRemaining: custDays,
      supplierDaysRemaining: supDays,
      status: 'expired_requires_override',
      summary:
        customerClaimExpiresAt === null
          ? 'Item was sold without warranty coverage. Manager override required.'
          : `Customer warranty expired ${Math.abs(custDays ?? 0)} day(s) ago (${customerClaimExpiresAt}). Manager override required.`,
    };
  }

  if (supplierRmaRecoverable) {
    return {
      customerWarrantyValid: true,
      supplierRmaRecoverable: true,
      customerDaysRemaining: custDays,
      supplierDaysRemaining: supDays,
      status: 'valid_recoverable',
      summary: `Valid claim (${custDays}d left for customer; ${supDays}d left to submit Supplier RMA).`,
    };
  }

  return {
    customerWarrantyValid: true,
    supplierRmaRecoverable: false,
    customerDaysRemaining: custDays,
    supplierDaysRemaining: supDays,
    status: 'valid_shop_bears_loss',
    summary: `Customer claim valid (${custDays}d left), but supplier shelf-warranty has lapsed — cost hits Warranty Loss expense.`,
  };
}

export type ShelfAlertSeverity = 'expired' | 'critical_7d' | 'warning_15d' | 'watch_30d' | 'healthy';

export function classifyShelfDeadline(todayIso: string, deadlineIso: string | null): {
  severity: ShelfAlertSeverity;
  daysRemaining: number | null;
} {
  if (!deadlineIso) {
return { severity: 'healthy', daysRemaining: null };
}

  const days = diffDaysIso(todayIso, deadlineIso);

  if (days < 0) {
return { severity: 'expired', daysRemaining: days };
}

  if (days <= 7) {
return { severity: 'critical_7d', daysRemaining: days };
}

  if (days <= 15) {
return { severity: 'warning_15d', daysRemaining: days };
}

  if (days <= 30) {
return { severity: 'watch_30d', daysRemaining: days };
}

  return { severity: 'healthy', daysRemaining: days };
}
