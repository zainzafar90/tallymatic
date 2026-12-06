import { describe, expect, it } from 'vitest';
import {
  classifyShelfDeadline,
  computeEffectiveSaleWarranty,
  evaluateClaimEligibility,
  type LotWarrantyClocks,
  type ProductWarrantyConfig,
} from '../warranty-claims.js';

describe('Differentiator #2 — Generic Dual-Clock Supplier Shelf-Warranty & Claims', () => {
  const cappedPolicy: ProductWarrantyConfig = {
    warrantyCapPolicy: 'capped_by_supplier',
    defaultCustomerWarrantyDays: 30,
    supplierWarrantyBufferDays: 2,
  };

  // Generic lot received Jan 1 with a 90-day supplier shelf-warranty (expires Apr 1)
  const sittingLot: LotWarrantyClocks = {
    lotId: 'lot-09',
    lotCode: 'SUP-LOT-09',
    receivedDate: '2026-01-01',
    shelfExpiryDate: null,
    supplierWarrantyUntil: '2026-04-01',
  };

  it('grants full 30-day warranty when lot is fresh on shelf', () => {
    const res = computeEffectiveSaleWarranty('2026-01-15', cappedPolicy, sittingLot);
    expect(res.isCovered).toBe(true);
    expect(res.claimExpiresAt).toBe('2026-02-14');
    expect(res.wasCappedBySupplierShelfWarranty).toBe(false);
    expect(res.warningMessage).toBeNull();
  });

  it('automatically caps customer warranty when stock sat 2.5 months on shelf', () => {
    // Sold Mar 20 -> nominal +30d would be Apr 19, but supplier expires Apr 1 (minus 2d buffer = Mar 30)
    const res = computeEffectiveSaleWarranty('2026-03-20', cappedPolicy, sittingLot);
    expect(res.isCovered).toBe(true);
    expect(res.claimExpiresAt).toBe('2026-03-30');
    expect(res.wasCappedBySupplierShelfWarranty).toBe(true);
    expect(res.warningMessage).toContain('capped');
  });

  it('blocks accidental warranty promise after 3 months on shelf (supplier warranty expired)', () => {
    const res = computeEffectiveSaleWarranty('2026-04-05', cappedPolicy, sittingLot);
    expect(res.isCovered).toBe(false);
    expect(res.claimExpiresAt).toBeNull();
    expect(res.wasCappedBySupplierShelfWarranty).toBe(true);
    expect(res.warningMessage).toContain('expired');
  });

  it('classifies claim eligibility into Recoverable RMA, Shop-Borne Loss, and Manager Override', () => {
    const recoverable = evaluateClaimEligibility('2026-02-10', '2026-02-14', '2026-04-01');
    expect(recoverable.status).toBe('valid_recoverable');

    const shopBears = evaluateClaimEligibility('2026-04-03', '2026-04-10', '2026-04-01');
    expect(shopBears.status).toBe('valid_shop_bears_loss');

    const expired = evaluateClaimEligibility('2026-02-20', '2026-02-14', '2026-04-01');
    expect(expired.status).toBe('expired_requires_override');
  });

  it('buckets shelf-warranty deadlines into expired / 7d / 15d / 30d / healthy alerts', () => {
    expect(classifyShelfDeadline('2026-04-05', '2026-04-01').severity).toBe('expired');
    expect(classifyShelfDeadline('2026-03-27', '2026-04-01').severity).toBe('critical_7d');
    expect(classifyShelfDeadline('2026-03-20', '2026-04-01').severity).toBe('warning_15d');
    expect(classifyShelfDeadline('2026-03-05', '2026-04-01').severity).toBe('watch_30d');
    expect(classifyShelfDeadline('2026-01-15', '2026-04-01').severity).toBe('healthy');
  });
});
