export interface OrderableConsumption {
  id: string;
  costLayerId: string;
  allocationSeq: number;
  createdAt: Date;
}

export interface OrderableLayer {
  id: string;
  lotId: string | null;
  layerDate: string;
  createdAt: Date;
}

export interface OrderableLot {
  id: string;
  shelfExpiryDate: string | null;
  supplierWarrantyUntil: string | null;
}

/* Shared FIFO/FEFO sequence matching fifo.ts */
export function orderLineConsumptions<T extends OrderableConsumption>(
  consumptions: T[],
  layerById: Map<string, OrderableLayer>,
  lotById: Map<string, OrderableLot>,
  isFefo: boolean
): T[] {
  return [...consumptions].sort((a, b) => {
    if (a.allocationSeq !== b.allocationSeq) {
      return a.allocationSeq - b.allocationSeq;
    }

    const la = layerById.get(a.costLayerId);
    const lb = layerById.get(b.costLayerId);

    if (isFefo) {
      const lotA = la?.lotId ? lotById.get(la.lotId) : undefined;
      const lotB = lb?.lotId ? lotById.get(lb.lotId) : undefined;
      const expA = lotA?.shelfExpiryDate ?? lotA?.supplierWarrantyUntil ?? '9999-12-31';
      const expB = lotB?.shelfExpiryDate ?? lotB?.supplierWarrantyUntil ?? '9999-12-31';

      if (expA !== expB) {
        return expA.localeCompare(expB);
      }
    }

    const dateCmp = (la?.layerDate ?? '').localeCompare(lb?.layerDate ?? '');

    if (dateCmp !== 0) {
      return dateCmp;
    }

    const layerCmp = a.costLayerId.localeCompare(b.costLayerId);

    if (layerCmp !== 0) {
      return layerCmp;
    }

    const timeCmp = (la?.createdAt.getTime() ?? 0) - (lb?.createdAt.getTime() ?? 0);

    if (timeCmp !== 0) {
      return timeCmp;
    }

    return a.id.localeCompare(b.id);
  });
}
