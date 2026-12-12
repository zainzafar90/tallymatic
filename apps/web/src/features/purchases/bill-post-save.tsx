import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatCurrency } from '../../app/format-currency';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { buildDocShareUrl } from '../sales/doc-share-message';
import { PostSaveSheet } from '../sales/post-save-sheet';

export interface PostedBill {
  id: string;
  number: string;
  total: number;
  partyName: string;
  phone: string;
}

export interface BillPostSaveProps {
  posted: PostedBill | null;
  currencyPrefix: string;
  onNew: () => void;
  onClose: () => void;
}

export function BillPostSave({ posted, currencyPrefix, onNew, onClose }: BillPostSaveProps) {
  const { t } = useTranslation('purchases');
  const [printOpen, setPrintOpen] = useState(false);

  return (
    <>
      <PostSaveSheet
        open={Boolean(posted) && !printOpen}
        title={t('postSave.billTitle')}
        documentNumber={posted?.number ?? ''}
        whatsappUrl={posted ? buildDocShareUrl({
          heading: t('postSave.billShare', { number: posted.number }),
          partyName: posted.partyName,
          total: formatCurrency(posted.total, currencyPrefix),
          phone: posted.phone,
        }) : ''}
        onPrint={() => setPrintOpen(true)}
        onNew={onNew}
        onClose={onClose}
      />
      <VoucherPdfModal
        isOpen={printOpen && Boolean(posted)}
        title={posted?.number ?? ''}
        basePdfUrl={posted ? `/api/purchases/bills/${encodeURIComponent(posted.id)}/pdf` : null}
        filename={posted?.number ?? 'supplier-bill'}
        documentType="VI"
        supportsThermal
        onClose={() => setPrintOpen(false)}
      />
    </>
  );
}
