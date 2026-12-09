import { ArrowDownLeft, ArrowLeft, ExternalLink, FileText, MessageCircle, Plus, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { ActionMenu } from '../../components/ui/action-menu';
import { Button } from '../../components/ui/button';
import { canRemind } from './khata-reminder';
import type { CustomerKhataView } from './khata.types';
import { ReminderSheet } from './reminder-sheet';

export type KhataDrawerKind = 'none' | 'tranche' | 'sale' | 'claim' | 'share';

export interface PartyHeaderProps {
  customer: CustomerKhataView;
  orgName: string;
  onBackMobile: () => void;
  onOpenDrawer: (kind: Exclude<KhataDrawerKind, 'none'>) => void;
  onOpenStatement: () => void;
}

export function PartyHeader({
  customer,
  orgName,
  onBackMobile,
  onOpenDrawer,
  onOpenStatement,
}: PartyHeaderProps) {
  const { t } = useTranslation('ledger');
  const { currencyPrefix } = useLocale();
  const [isReminderOpen, setIsReminderOpen] = useState(false);

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="mb-3 flex items-center justify-between lg:hidden">
        <button
          type="button"
          onClick={onBackMobile}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-600 dark:text-zinc-300"
        >
          <ArrowLeft className="size-4 rtl:rotate-180" />
          {t('backToParties')}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-lg font-semibold text-zinc-950 dark:text-white">
              {customer.businessName}
            </h2>
            <span className="font-mono-num text-xs text-zinc-500">{customer.accountNumber}</span>
          </div>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {t('header.billedPaid', {
              phone: customer.phone,
              billed: formatDisplayCurrency(customer.totalBilled, currencyPrefix),
              paid: formatDisplayCurrency(customer.totalCollected, currencyPrefix),
            })}
          </p>
        </div>

        <div className="text-end">
          <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">{t('openLedgerBalance')}</p>
          <p className="font-mono-num text-xl font-semibold text-emerald-600 dark:text-emerald-400">
            {formatDisplayCurrency(customer.openReceivable, currencyPrefix)}
          </p>
        </div>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-zinc-950/5 pt-3.5 dark:border-white/5">
        <Button size="sm" variant="primary" onClick={() => onOpenDrawer('tranche')} className="hidden lg:inline-flex">
          <ArrowDownLeft className="size-3.5" />
          {t('gotPayment')}
        </Button>
        <Button size="sm" variant="dark" onClick={() => onOpenDrawer('sale')} className="hidden lg:inline-flex">
          <Plus className="size-3.5" />
          {t('newBill')}
        </Button>
        <Button size="sm" variant="outline" disabled={!canRemind(customer.openReceivable)} onClick={() => setIsReminderOpen(true)}>
          <MessageCircle className="size-3.5 text-emerald-500" />
          {t('whatsAppReminder')}
        </Button>
        <Button size="sm" variant="outline" onClick={onOpenStatement}>
          <FileText className="size-3.5" />
          {t('monthlyLedger')}
        </Button>

        <div className="ms-auto">
          <ActionMenu
            label={t('header.more')}
            items={[
              { label: t('logClaim'), icon: <ShieldAlert className="size-3.5 text-rose-500" />, onClick: () => onOpenDrawer('claim') },
              { label: t('liveStatementLink'), icon: <ExternalLink className="size-3.5 text-zinc-400" />, onClick: () => onOpenDrawer('share') },
            ]}
          />
        </div>
      </div>
      <ReminderSheet
        open={isReminderOpen}
        input={{ name: customer.businessName, org: orgName, netBalance: customer.openReceivable, phone: customer.phone }}
        onClose={() => setIsReminderOpen(false)}
      />
    </div>
  );
}
