import { Banknote, ClipboardList, FilePlus2, RotateCcw } from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { ActionMenu } from '../../components/ui/action-menu';
import { Button } from '../../components/ui/button';
import type { PurchasesTab } from './purchases-page';
import type { PurchasesOverviewDto } from './purchases.types';

export interface PurchasesPageHeaderProps {
  tab: PurchasesTab;
  currencyPrefix: string;
  hideCost: boolean;
  summary: PurchasesOverviewDto['summary'];
  canAddPo: boolean;
  canAddBill: boolean;
  canAddCredit: boolean;
  canAddPayment: boolean;
  onNewPo: () => void;
  onNewBill: () => void;
  onNewCredit: () => void;
  onPaySupplier: () => void;
}

const TAB_TITLES: Record<PurchasesTab, ParseKeys<'purchases'>> = {
  orders: 'page.titles.orders',
  bills: 'page.titles.bills',
  payments: 'page.titles.payments',
};

const PRIMARY_LABELS: Record<PurchasesTab, ParseKeys<'purchases'>> = {
  orders: 'actions.newPurchaseOrder',
  bills: 'actions.newSupplierBill',
  payments: 'actions.paySupplier',
};

export function PurchasesPageHeader({
  tab,
  currencyPrefix,
  hideCost,
  summary,
  canAddPo,
  canAddBill,
  canAddCredit,
  canAddPayment,
  onNewPo,
  onNewBill,
  onNewCredit,
  onPaySupplier,
}: PurchasesPageHeaderProps) {
  const { t } = useTranslation(['purchases', 'common']);
  const amount = tab === 'payments' ? summary.totalPaid : summary.totalPayables;
  const canPrimary = (tab === 'orders' && canAddPo) || (tab === 'payments' && canAddPayment) || (tab === 'bills' && canAddBill);

  function handlePrimaryAction() {
    if (tab === 'orders') {
      onNewPo();
    } else if (tab === 'payments') {
      onPaySupplier();
    } else {
      onNewBill();
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{t(TAB_TITLES[tab])}</h1>
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
          {tab === 'orders' && t('page.openOrders', { count: summary.openOrders })}
          {tab !== 'orders' && (
            <>
              {tab === 'payments' ? t('payments.columns.totalSettled') : t('page.payable')}{' '}
              <span className="font-mono-num font-semibold text-rose-600 dark:text-rose-400">
                {hideCost ? t('page.hidden') : formatDisplayCurrency(amount, currencyPrefix)}
              </span>
            </>
          )}
          {tab === 'bills' && <> · {t('page.unpaidBills', { count: summary.openBills })}</>}
        </p>
      </div>

      {(canAddPo || canAddBill || canAddCredit || canAddPayment) && (
        <div className="flex items-center gap-2">
          <ActionMenu
            label={t('page.more')}
            items={[
              ...(canAddPo ? [{ label: t('actions.newPurchaseOrder'), icon: <ClipboardList className="size-3.5 text-zinc-400" />, onClick: onNewPo }] : []),
              ...(canAddBill ? [{ label: t('actions.newSupplierBill'), icon: <FilePlus2 className="size-3.5 text-zinc-400" />, onClick: onNewBill }] : []),
              ...(canAddCredit ? [{ label: t('actions.purchaseReturn'), icon: <RotateCcw className="size-3.5 text-zinc-400" />, onClick: onNewCredit }] : []),
              ...(canAddPayment ? [{ label: t('actions.paySupplier'), icon: <Banknote className="size-3.5 text-zinc-400" />, onClick: onPaySupplier }] : []),
            ]}
          />
          {canPrimary && (
            <Button size="sm" variant="primary" onClick={handlePrimaryAction}>
              <FilePlus2 className="size-3.5" /> {t(PRIMARY_LABELS[tab])}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
