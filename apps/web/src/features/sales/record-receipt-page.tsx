import type { NavigateFn } from '../../app/nav-items';
import { ReceivePaymentDrawer } from '../khata/receive-payment-drawer';
import { SalesReceiptsPage } from './sales-receipts-page';

export interface RecordReceiptPageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialInvoiceId?: string;
}

export function RecordReceiptPage({ onNavigate, initialCustomerId, initialInvoiceId }: RecordReceiptPageProps) {
  return (
    <>
      <SalesReceiptsPage onNavigate={onNavigate} />
      <ReceivePaymentDrawer
        partyId={initialCustomerId}
        invoiceId={initialInvoiceId}
        open
        onClose={() => onNavigate('sales-receipts')}
      />
    </>
  );
}
