import { useTranslation } from 'react-i18next';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { PurchaseOrderDrawer } from './purchase-order-drawer';
import type { PurchasePdfTarget } from './purchase-payments-table';
import type { PurchasesOverviewDto } from './purchases.types';
import { SupplierCreditDrawer } from './supplier-credit-drawer';
import { SupplierPaymentDrawer } from './supplier-payment-drawer';

export interface PurchasesDrawersProps {
  drawerData?: PurchasesOverviewDto;
  isPoOpen: boolean;
  isVcOpen: boolean;
  isPayOpen: boolean;
  paySupplierId?: string;
  actionSeq?: number;
  pdfTarget: PurchasePdfTarget | null;
  voidTarget: VoidDocumentTarget | null;
  onClosePo: () => void;
  onCloseVc: () => void;
  onClosePay: () => void;
  onClosePdf: () => void;
  onCloseVoid: () => void;
}

export function PurchasesDrawers({
  drawerData,
  isPoOpen,
  isVcOpen,
  isPayOpen,
  paySupplierId,
  actionSeq,
  pdfTarget,
  voidTarget,
  onClosePo,
  onCloseVc,
  onClosePay,
  onClosePdf,
  onCloseVoid,
}: PurchasesDrawersProps) {
  const { t } = useTranslation('purchases');

  return (
    <>
      {isPoOpen && drawerData && <PurchaseOrderDrawer key="po-drawer" isOpen data={drawerData} onClose={onClosePo} />}
      {isVcOpen && drawerData && <SupplierCreditDrawer key="vc-drawer" isOpen data={drawerData} onClose={onCloseVc} />}
      {isPayOpen && drawerData && (
        <SupplierPaymentDrawer
          key={`pay-${paySupplierId ?? 'default'}-${actionSeq ?? 0}`}
          isOpen
          data={drawerData}
          initialSupplierId={paySupplierId}
          onClose={onClosePay}
        />
      )}
      <VoucherPdfModal
        isOpen={Boolean(pdfTarget)}
        title={pdfTarget?.title ?? t('page.documentPdf')}
        basePdfUrl={pdfTarget?.url ?? null}
        filename={pdfTarget?.filename ?? 'purchase-document'}
        documentType={pdfTarget?.documentType}
        supportsThermal={pdfTarget?.supportsThermal ?? true}
        sharePhone={pdfTarget?.sharePhone}
        shareSummary={pdfTarget?.summary}
        onClose={onClosePdf}
      />
      <VoidDocumentDialog key={voidTarget?.endpoint ?? 'void-purch'} target={voidTarget} onClose={onCloseVoid} />
    </>
  );
}
