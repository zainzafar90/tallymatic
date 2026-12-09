import { useTranslation } from 'react-i18next';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { ReceivePaymentForm } from './receive-payment-form';

export interface ReceivePaymentDrawerProps {
  partyId?: string;
  invoiceId?: string;
  open: boolean;
  onClose: () => void;
}

export function ReceivePaymentDrawer({ partyId, invoiceId, open, onClose }: ReceivePaymentDrawerProps) {
  const { t } = useTranslation('ledger');

  return (
    <SheetDialog isOpen={open} title={t('gotPayment')} size="lg" onClose={onClose}>
      <ReceivePaymentForm partyId={partyId} invoiceId={invoiceId} onClose={onClose} />
    </SheetDialog>
  );
}
