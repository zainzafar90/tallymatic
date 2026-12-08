import { useTranslation } from 'react-i18next';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { CombinedSaleDrawer } from './combined-sale-drawer';
import type { useKhataMutations } from './khata.queries';
import type { BusinessUnitSummary, CustomerKhataView, InvoiceView } from './khata.types';
import { LiveKhataSharePanel } from './live-khata-share-panel';
import type { KhataDrawerKind } from './party-header';
import { TranchePaymentDrawer } from './tranche-payment-drawer';
import { WarrantyClaimDrawer } from './warranty-claim-drawer';

export interface KhataDrawersProps {
  drawer: KhataDrawerKind;
  customer: CustomerKhataView;
  today: string;
  businessUnits: BusinessUnitSummary[];
  openInvoices: InvoiceView[];
  mutations: ReturnType<typeof useKhataMutations>;
  onClose: () => void;
}

export function KhataDrawers({
  drawer,
  customer,
  today,
  businessUnits,
  openInvoices,
  mutations,
  onClose,
}: KhataDrawersProps) {
  const { t } = useTranslation('ledger');
  const { trancheMutation, saleMutation, claimMutation } = mutations;
  const name = customer.businessName;

  return (
    <>
      <SheetDialog
        isOpen={drawer === 'tranche'}
        title={t('gotPayment')}
        subtitle={t('drawer.trancheSubtitle', { name })}
        size="xl"
        onClose={onClose}
      >
        <TranchePaymentDrawer
          key={`tranche-${customer.id}`}
          customerId={customer.id}
          openInvoices={openInvoices}
          today={today}
          isSubmitting={trancheMutation.isPending}
          onCancel={onClose}
          onSubmit={(payload) => trancheMutation.mutate(payload)}
        />
      </SheetDialog>

      <SheetDialog
        isOpen={drawer === 'sale'}
        title={t('newBill')}
        subtitle={t('drawer.saleSubtitle', { name })}
        size="2xl"
        onClose={onClose}
      >
        <CombinedSaleDrawer
          key={`sale-${customer.id}`}
          customerId={customer.id}
          today={today}
          businessUnits={businessUnits}
          isSubmitting={saleMutation.isPending}
          onCancel={onClose}
          onSubmit={(payload) => saleMutation.mutate(payload)}
        />
      </SheetDialog>

      <SheetDialog
        isOpen={drawer === 'claim'}
        title={t('logClaim')}
        subtitle={t('drawer.claimSubtitle', { name })}
        size="xl"
        onClose={onClose}
      >
        <WarrantyClaimDrawer
          key={`claim-${customer.id}`}
          customerId={customer.id}
          invoices={customer.invoices}
          today={today}
          isSubmitting={claimMutation.isPending}
          onCancel={onClose}
          onSubmit={(payload) => claimMutation.mutate(payload)}
        />
      </SheetDialog>

      <SheetDialog
        isOpen={drawer === 'share'}
        title={t('liveStatementLink')}
        subtitle={name}
        size="md"
        onClose={onClose}
      >
        <LiveKhataSharePanel liveKhataToken={customer.liveKhataToken} onClose={onClose} />
      </SheetDialog>
    </>
  );
}
