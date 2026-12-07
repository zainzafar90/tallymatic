import { classifyShelfDeadline, type ShelfAlertSeverity } from './warranty-claims.js';

export const SHELF_SEVERITY_RANK: Record<ShelfAlertSeverity, number> = {
  expired: 0,
  critical_7d: 1,
  warning_15d: 2,
  watch_30d: 3,
  healthy: 4,
};

export interface DualClockLotInput {
  qtyRemaining: number;
  warehouseType?: string | null;
  shelfExpiryDate: string | null;
  supplierWarrantyUntil: string | null;
}

export interface DualClockRiskResult {
  severity: ShelfAlertSeverity;
  supplierSeverity: ShelfAlertSeverity;
  physicalSeverity: ShelfAlertSeverity;
  supplierDaysRemaining: number | null;
  physicalDaysRemaining: number | null;
  minDaysRemaining: number | null;
  isAtRisk: boolean;
}

export function evaluateLotDualClockRisk(todayIso: string, lot: DualClockLotInput): DualClockRiskResult {
  const supClock = classifyShelfDeadline(todayIso, lot.supplierWarrantyUntil);
  const physClock = classifyShelfDeadline(todayIso, lot.shelfExpiryDate);
  const severity =
    SHELF_SEVERITY_RANK[supClock.severity] <= SHELF_SEVERITY_RANK[physClock.severity]
      ? supClock.severity
      : physClock.severity;

  let minDaysRemaining: number | null;

  if (supClock.daysRemaining !== null && physClock.daysRemaining !== null) {
    minDaysRemaining = Math.min(supClock.daysRemaining, physClock.daysRemaining);
  } else {
    minDaysRemaining = supClock.daysRemaining ?? physClock.daysRemaining;
  }

  const isSellable = lot.qtyRemaining > 0 && lot.warehouseType !== 'quarantine_claim';
  const isAtRisk = isSellable && severity !== 'healthy';

  return {
    severity,
    supplierSeverity: supClock.severity,
    physicalSeverity: physClock.severity,
    supplierDaysRemaining: supClock.daysRemaining,
    physicalDaysRemaining: physClock.daysRemaining,
    minDaysRemaining,
    isAtRisk,
  };
}
