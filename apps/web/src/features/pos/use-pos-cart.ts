import { useMemo, useRef, useState } from 'react';
import type { SearchProductHit } from '../masters/masters-search.api';
import { addCartLine, changeCartLineQty, removeCartLine } from './pos-cart-lines';
import type { PosCartLine } from './pos-cart-panel';

export interface PosCartOptions {
  isLocked: () => boolean;
  onChange: () => void;
}

export function usePosCart(initial: PosCartLine[], { isLocked, onChange }: PosCartOptions) {
  const [cart, setCart] = useState<PosCartLine[]>(initial);
  const [saleEpoch, setSaleEpoch] = useState(0);
  const saleEpochRef = useRef(0);
  const lastAddedIdRef = useRef<string | null>(null);
  const cartQtyById = useMemo(() => new Map(cart.map((line) => [line.productId, line.qty])), [cart]);

  /* Late lookups from a finished sale are dropped */
  function add(prod: SearchProductHit, qty = 1, epoch = saleEpochRef.current) {
    if (isLocked() || epoch !== saleEpochRef.current) {
      return;
    }

    lastAddedIdRef.current = prod.id;
    onChange();
    setCart((prev) => addCartLine(prev, prod, qty));
  }

  function changeQty(productId: string, delta: number) {
    lastAddedIdRef.current = productId;
    onChange();
    setCart((prev) => changeCartLineQty(prev, productId, delta));
  }

  function adjustLastQty(delta: number) {
    const targetId = lastAddedIdRef.current ?? cart[cart.length - 1]?.productId;

    if (targetId && !isLocked()) {
      changeQty(targetId, delta);
    }
  }

  function remove(productId: string) {
    onChange();
    setCart((prev) => removeCartLine(prev, productId));
  }

  function reset() {
    saleEpochRef.current += 1;
    lastAddedIdRef.current = null;
    setSaleEpoch(saleEpochRef.current);
    setCart([]);
  }

  return { cart, saleEpoch, cartQtyById, add, changeQty, adjustLastQty, remove, reset };
}
