import { QuickCreatePartyDialog, type QuickCreatedParty } from '../masters/quick-create-party-dialog';
import { QuickCreateProductDialog } from '../masters/quick-create-product-dialog';
import type { ProductMasterDto } from '../masters/masters.types';

export interface BillQuickCreateProps {
  supplierName: string | null;
  productTarget: { idx: number; name: string } | null;
  businessUnits: Array<{ id: string; name: string }>;
  onCloseSupplier: () => void;
  onCloseProduct: () => void;
  onSupplierCreated: (party: QuickCreatedParty) => void;
  onProductCreated: (idx: number, product: ProductMasterDto) => void;
}

export function BillQuickCreate(props: BillQuickCreateProps) {
  return (
    <>
      <QuickCreatePartyDialog
        kind="supplier" open={props.supplierName !== null} initialName={props.supplierName ?? ''}
        onClose={props.onCloseSupplier} onCreated={props.onSupplierCreated}
      />
      <QuickCreateProductDialog
        open={props.productTarget !== null} initialName={props.productTarget?.name ?? ''} businessUnits={props.businessUnits}
        onClose={props.onCloseProduct} onCreated={(product) => props.onProductCreated(props.productTarget?.idx ?? 0, product)}
      />
    </>
  );
}
