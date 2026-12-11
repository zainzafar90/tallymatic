import { useTranslation } from 'react-i18next';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { CombinedSaleDrawer } from './combined-sale-drawer';
import type { useKhataMutations } from './khata.queries';
import type { BusinessUnitSummary, CustomerKhataView } from './khata.types';
import { LiveKhataSharePanel } from './live-khata-share-panel';
import type { KhataDrawerKind } from './party-header';
import { ReceivePaymentDrawer } from './receive-payment-drawer';
import { WarrantyClaimDrawer } from './warranty-claim-drawer';

export interface KhataDrawersProps {
  drawer: KhataDrawerKind;
  customer: CustomerKhataView;
  isDetailLoading?: boolean;
  today: string;
  businessUnits: BusinessUnitSummary[];
  mutations: ReturnType<typeof useKhataMutations>;
  onClose: () => void;
}

export function KhataDrawers({
  drawer,
  customer,
  isDetailLoading = false,
  today,
  businessUnits,
  mutations,
  onClose,
}: KhataDrawersProps) {
  const { t } = useTranslation('ledger');
  const { saleMutation, claimMutation } = mutations;
  const name = customer.businessName;

  return (
    <>
      <ReceivePaymentDrawer partyId={customer.id} open={drawer === 'tranche'} onClose={onClose} />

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
        {isDetailLoading ? (
          <p className="py-6 text-center text-sm text-zinc-500 dark:text-zinc-400">{t('drawer.loadingInvoices')}</p>
        ) : (
          <WarrantyClaimDrawer
            key={`claim-${customer.id}`}
            customerId={customer.id}
            invoices={[...customer.invoices].reverse()}
            today={today}
            isSubmitting={claimMutation.isPending}
            onCancel={onClose}
            onSubmit={(payload) => claimMutation.mutate(payload)}
          />
        )}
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
