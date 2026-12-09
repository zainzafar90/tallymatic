import { useState } from 'react';
import type { ComboboxOption } from '../../components/ui/combobox';

export interface ProductCreateTarget {
  idx: number;
  name: string;
}

export function useInvoiceQuickCreate() {
  const [customerName, setCustomerName] = useState<string | null>(null);
  const [productTarget, setProductTarget] = useState<ProductCreateTarget | null>(null);
  const [extraProductOptions, setExtraProductOptions] = useState<Map<string, ComboboxOption>>(() => new Map());

  function rememberProduct(id: string, label: string) {
    setExtraProductOptions((prev) => new Map(prev).set(id, { value: id, label }));
  }

  return { customerName, setCustomerName, productTarget, setProductTarget, extraProductOptions, rememberProduct };
}
