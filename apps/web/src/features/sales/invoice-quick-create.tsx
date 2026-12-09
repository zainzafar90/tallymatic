import type { SearchPartyHit, SearchProductHit } from '../masters/masters-search.api';
import { partyHitFromCreated, productHitFromCreated } from '../masters/quick-create-hits';
import { QuickCreatePartyDialog } from '../masters/quick-create-party-dialog';
import { QuickCreateProductDialog } from '../masters/quick-create-product-dialog';

export interface InvoiceQuickCreateProps {
  customerName: string | null;
  productTarget: { idx: number; name: string } | null;
  businessUnits: Array<{ id: string; name: string }>;
  onCloseCustomer: () => void;
  onCloseProduct: () => void;
  onCustomerCreated: (id: string, hit: SearchPartyHit) => void;
  onProductCreated: (idx: number, hit: SearchProductHit, label: string) => void;
}

export function InvoiceQuickCreate(props: InvoiceQuickCreateProps) {
  return (
    <>
      <QuickCreatePartyDialog
        kind="customer" open={props.customerName !== null} initialName={props.customerName ?? ''}
        onClose={props.onCloseCustomer} onCreated={(party) => props.onCustomerCreated(party.id, partyHitFromCreated(party))}
      />
      <QuickCreateProductDialog
        open={props.productTarget !== null} initialName={props.productTarget?.name ?? ''} businessUnits={props.businessUnits}
        onClose={props.onCloseProduct}
        onCreated={(product) => props.onProductCreated(props.productTarget?.idx ?? 0, productHitFromCreated(product), `${product.code} · ${product.name}`)}
      />
    </>
  );
}
