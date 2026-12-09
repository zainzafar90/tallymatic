import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatCurrency } from '../../app/format-currency';
import { buildDocShareUrl } from './doc-share-message';
import { InvoicePrintModal, type PrintTemplateKind } from './invoice-print-modal';
import { PostSaveSheet } from './post-save-sheet';

export interface PostedInvoice {
  id: string;
  number: string;
  total: number;
  partyName: string;
  phone: string;
}

export interface InvoicePostSaveProps {
  posted: PostedInvoice | null;
  currencyPrefix: string;
  template: PrintTemplateKind;
  onNew: () => void;
  onClose: () => void;
}

export function InvoicePostSave({ posted, currencyPrefix, template, onNew, onClose }: InvoicePostSaveProps) {
  const { t } = useTranslation('sales');
  const [printOpen, setPrintOpen] = useState(false);

  return (
    <>
      <PostSaveSheet
        open={Boolean(posted) && !printOpen}
        title={t('postSave.invoiceTitle')}
        documentNumber={posted?.number ?? ''}
        whatsappUrl={posted ? buildDocShareUrl({
          heading: t('postSave.invoiceShare', { number: posted.number }),
          partyName: posted.partyName,
          total: formatCurrency(posted.total, currencyPrefix),
          phone: posted.phone,
        }) : ''}
        onPrint={() => setPrintOpen(true)}
        onNew={onNew}
        onClose={onClose}
      />
      <InvoicePrintModal invoiceId={printOpen && posted ? posted.id : null} initialTemplate={template} onClose={() => setPrintOpen(false)} />
    </>
  );
}
