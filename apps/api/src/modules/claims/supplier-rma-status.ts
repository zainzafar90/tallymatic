import type { claims } from '@tezaccount/db';

type Recovery = Pick<typeof claims.$inferSelect, 'claimStatus' | 'resolution' | 'supplierRmaOutcome' | 'quarantineLotId'>;

export function resolveSupplierRmaStatus(claim: Recovery) {
  if (claim.claimStatus === 'settled') {
    if (claim.supplierRmaOutcome) {
      return claim.supplierRmaOutcome;
    }

    /* Earlier settlements overwrote the Customer remedy. */
    if (['supplier_replacement', 'supplier_credit', 'written_off'].includes(claim.resolution)) {
      return claim.resolution;
    }

    return 'not_required';
  }

  if (claim.claimStatus === 'approved') {
    return claim.quarantineLotId ? 'open_with_supplier' : 'needs_review';
  }

  return claim.claimStatus === 'rejected' ? 'unrecoverable' : 'customer_logged';
}
