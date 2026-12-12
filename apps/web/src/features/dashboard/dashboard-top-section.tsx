import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { QuickExpenseDrawer } from '../banking/quick-expense-drawer';
import { ReceivePaymentDrawer } from '../khata/receive-payment-drawer';
import type { DashboardOverviewResponse } from './dashboard.api';
import { DashboardAttentionRow } from './dashboard-attention-row';
import { DashboardSummaryCards } from './dashboard-summary-cards';
import { usePosOfflineCount } from './use-pos-offline-count';

export interface DashboardTopSectionProps {
  kpis: DashboardOverviewResponse['kpis'];
  currencyPrefix: string;
  branchScoped?: boolean;
  showSummary: boolean;
  onNavigate: NavigateFn;
}

type OpenDrawer = 'receive' | 'expense' | null;

export function DashboardTopSection({ kpis, currencyPrefix, branchScoped, onNavigate, showSummary }: DashboardTopSectionProps) {
  const { t } = useTranslation('dashboard');
  const [drawer, setDrawer] = useState<OpenDrawer>(null);
  const offlineCount = usePosOfflineCount();
  const close = () => setDrawer(null);

  return (
    <section className="space-y-3">
      {showSummary && <DashboardSummaryCards kpis={kpis} currencyPrefix={currencyPrefix} branchScoped={branchScoped} onOpen={(section) => onNavigate(section)} />}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" onClick={() => onNavigate('pos')}>
          <Plus className="size-3.5" /> {t('actions.sale')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setDrawer('receive')}>
          <Plus className="size-3.5" /> {t('actions.receivePayment')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => onNavigate('new-supplier-bill')}>
          <Plus className="size-3.5" /> {t('actions.purchase')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setDrawer('expense')}>
          <Plus className="size-3.5" /> {t('actions.expense')}
        </Button>
      </div>

      <DashboardAttentionRow kpis={kpis} offlineCount={offlineCount} onOpen={(section) => onNavigate(section)} />

      {drawer === 'receive' && <ReceivePaymentDrawer open onClose={close} />}
      {drawer === 'expense' && <QuickExpenseDrawer open onClose={close} />}
    </section>
  );
}
