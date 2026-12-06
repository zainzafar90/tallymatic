import { ArrowDownLeft, ArrowLeft, ExternalLink, MessageCircle, Plus, ShieldAlert } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import type { CustomerKhataView } from './khata.types';

export type KhataDrawerKind = 'none' | 'tranche' | 'sale' | 'claim' | 'share';

export interface PartyHeaderProps {
  customer: CustomerKhataView;
  whatsAppUrl: string;
  onBackMobile: () => void;
  onOpenDrawer: (kind: Exclude<KhataDrawerKind, 'none'>) => void;
}

export function PartyHeader({
  customer,
  whatsAppUrl,
  onBackMobile,
  onOpenDrawer,
}: PartyHeaderProps) {
  const { t } = useLocale();

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 sm:p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="mb-3 flex items-center justify-between lg:hidden">
        <button
          type="button"
          onClick={onBackMobile}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-zinc-600 dark:text-zinc-300"
        >
          <ArrowLeft className="size-4 rtl:rotate-180" />
          {t.backToParties}
        </button>
        <Button variant="dangerOutline" size="xs" onClick={() => onOpenDrawer('claim')}>
          <ShieldAlert className="size-3.5" />
          {t.logClaim}
        </Button>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl/7 font-semibold text-zinc-950 dark:text-white">
              {customer.businessName}
            </h2>
            <Badge color="zinc" className="font-mono-num">
              {customer.accountNumber}
            </Badge>
          </div>
          <p className="mt-1 text-sm/6 text-zinc-500 dark:text-zinc-400">
            {customer.phone} · Billed{' '}
            <span className="font-mono-num font-medium text-zinc-900 dark:text-zinc-100">
              {formatCurrency(customer.totalBilled, t.currencyPrefix)}
            </span>{' '}
            · Paid{' '}
            <span className="font-mono-num font-medium text-emerald-600 dark:text-emerald-400">
              {formatCurrency(customer.totalCollected, t.currencyPrefix)}
            </span>
          </p>
        </div>

        <div className="text-end">
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            {t.openKhataBalance}
          </p>
          <p className="font-mono-num text-2xl/8 font-semibold text-emerald-600 dark:text-emerald-400">
            {formatCurrency(customer.openReceivable, t.currencyPrefix)}
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-950/10 pt-4 dark:border-white/10">
        <div className="hidden flex-wrap items-center gap-2 lg:flex">
          <Button variant="primary" onClick={() => onOpenDrawer('tranche')}>
            <ArrowDownLeft className="size-4" />
            {t.gotPayment}
          </Button>
          <Button variant="dark" onClick={() => onOpenDrawer('sale')}>
            <Plus className="size-4" />
            {t.newBill}
          </Button>
          <Button variant="dangerOutline" onClick={() => onOpenDrawer('claim')}>
            <ShieldAlert className="size-4" />
            {t.logClaim}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:ms-auto">
          <a
            href={whatsAppUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600/25 bg-emerald-500/10 px-3 py-2 text-sm/5 font-semibold text-emerald-700 hover:bg-emerald-500/15 sm:py-1.5 sm:text-xs/5 dark:border-emerald-400/20 dark:text-emerald-300"
          >
            <MessageCircle className="size-4 sm:size-3.5" />
            {t.whatsAppReminder}
          </a>
          <Button variant="outline" size="sm" onClick={() => onOpenDrawer('share')}>
            <ExternalLink className="size-4 sm:size-3.5" />
            {t.liveKhataLink}
          </Button>
        </div>
      </div>
    </div>
  );
}
