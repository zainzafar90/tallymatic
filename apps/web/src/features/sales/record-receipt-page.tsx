import type { NavigateFn } from '../../app/nav-items';
import { ReceivePaymentDrawer } from '../khata/receive-payment-drawer';

export interface RecordReceiptPageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialInvoiceId?: string;
}

export function RecordReceiptPage({ onNavigate, initialCustomerId, initialInvoiceId }: RecordReceiptPageProps) {
  return (
    <ReceivePaymentDrawer
      partyId={initialCustomerId}
      invoiceId={initialInvoiceId}
      open
      onClose={() => onNavigate('sales-receipts')}
    />
  );
}
