import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ParseKeys } from 'i18next';
import { MessageSquareText, Plug, ShoppingBag, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { SectionHeader } from '../../components/ui/section-header';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { SmsLog } from './sms-log';
import { ShopifyOrders } from './shopify-orders';
import { IntegrationDrawer } from './integration-drawer';
import { OctalImportDrawer } from './octal-import-drawer';
import { PlatformOverviewCards } from './platform-overview-cards';
import { usePlatformMutations, usePlatformOverview } from './platform.queries';

type PlatformKey = ParseKeys<'platform'>;

const ADDON_LIST = [
  { key: 'addon_analytical', labelKey: 'plan.addons.analytical' },
  { key: 'addon_shopify', labelKey: 'plan.addons.shopify' },
  { key: 'addon_whatsapp', labelKey: 'plan.addons.whatsapp' },
  { key: 'addon_online_payments', labelKey: 'plan.addons.onlinePayments' },
  { key: 'addon_fbr_live', labelKey: 'plan.addons.fbrLive' },
] as const satisfies ReadonlyArray<{ key: string; labelKey: PlatformKey }>;

export function PlatformPage() {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('platform');
  const query = usePlatformOverview();
  const { data: session } = useSessionQuery();
  const canReadSms = hasSessionPermission(session, 'whatsapp_reminders', 'view');
  const canReadOrders = (session?.actorRole === 'owner' || session?.actorRole === 'manager')
    && hasSessionPermission(session, 'shopify_sync', 'view') && hasSessionPermission(session, 'sales_orders', 'view');
  const [drawer, setDrawer] = useState<'none' | 'import' | 'integration' | 'sms' | 'shopify'>('none');
  const muts = usePlatformMutations(
    (msg, keepOpen) => {
      toast.success(msg);

      if (!keepOpen) {
        setDrawer('none');
      }
    },
    (msg) => toast.error(msg)
  );

  if (query.isPending && !query.data) {
    return <PageSkeleton variant="table" label={t('page.loading')} />;
  }

  if (query.isError || !query.data) {
    return <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700">{t('page.loadFailed')}</div>;
  }

  const d = query.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title={t('page.title')}
        subtitle={t('page.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canReadOrders && (
              <Button size="xs" variant="outline" onClick={() => setDrawer('shopify')}>
                <ShoppingBag className="size-3.5" /> {t('website.orders')}
              </Button>
            )}
            {canReadSms && (
              <Button size="xs" variant="outline" onClick={() => setDrawer('sms')}>
                <MessageSquareText className="size-3.5" /> {t('smsLog.title')}
              </Button>
            )}
            <Button size="xs" variant="outline" onClick={() => setDrawer('integration')}>
              <Plug className="size-3.5" /> {t('page.connectors')}
            </Button>
            <Button size="xs" variant="primary" onClick={() => setDrawer('import')}>
              <Upload className="size-3.5" /> {t('page.importer')}
            </Button>
          </div>
        }
      />

      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('plan.title')}</h3>
            <p className="text-xs text-zinc-500">{t('plan.hint')}</p>
          </div>
          <Badge color="emerald">{d.subscription.planName}</Badge>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5">
          {d.plans.map((plan) => {
            const isActive = plan.code === d.subscription.planCode;

            return (
              <div
                key={plan.code}
                className={`rounded-lg border p-3 text-xs ${isActive ? 'border-emerald-500 bg-emerald-500/5' : 'border-zinc-950/10 dark:border-white/10'}`}
              >
                <p className="font-semibold text-zinc-950 dark:text-white">{plan.name}</p>
                <p className="font-mono-num mt-1 text-zinc-600 dark:text-zinc-300">
                  {plan.monthlyPrice === 0 ? t('plan.custom') : t('plan.perMonth', { price: formatDisplayCurrency(plan.monthlyPrice, currencyPrefix) })}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-500">{t('plan.limits', {
                  users: t('plan.users', { count: plan.maxUsers }),
                  locations: t('plan.locations', { count: plan.maxLocations }),
                })}</p>
                <Button
                  size="xs"
                  variant={isActive ? 'dark' : 'outline'}
                  disabled={isActive || muts.updatePlan.isPending}
                  className="mt-2 w-full"
                  onClick={() => muts.updatePlan.mutate({ planCode: plan.code, billingCycle: 'monthly' })}
                >
                  {isActive ? t('plan.current') : t('plan.switch')}
                </Button>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {ADDON_LIST.map((addon) => {
            const enabled = d.subscription.enabledAddons.includes(addon.key);

            return (
              <button
                key={addon.key}
                type="button"
                onClick={() => muts.toggleAddon.mutate({ addonKey: addon.key, enabled: !enabled })}
                className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium ${enabled ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-zinc-950/10 text-zinc-600 dark:border-white/10 dark:text-zinc-300'}`}
              >
                {enabled ? '✓ ' : '+ '}{t(addon.labelKey)}
              </button>
            );
          })}
        </div>
      </div>

      <PlatformOverviewCards data={d} currencyPrefix={currencyPrefix} onOpenShopify={canReadOrders ? () => setDrawer('shopify') : undefined} />
      {canReadOrders && drawer === 'shopify' && <ShopifyOrders onClose={() => setDrawer('none')} />}
      {canReadSms && drawer === 'sms' && <SmsLog onClose={() => setDrawer('none')} />}

      <SheetDialog isOpen={drawer === 'import'} onClose={() => setDrawer('none')} title={t('dialogs.import')}>
        <OctalImportDrawer
          isSubmitting={muts.importData.isPending}
          lastResult={muts.importData.data?.import ?? null}
          onRunImport={(p) => muts.importData.mutate(p)}
        />
      </SheetDialog>

      <SheetDialog isOpen={drawer === 'integration'} onClose={() => setDrawer('none')} title={t('dialogs.integration')}>
        <IntegrationDrawer
          isSubmitting={muts.saveIntegration.isPending || muts.sendMessage.isPending}
          onSaveIntegration={(p) => muts.saveIntegration.mutate(p)}
          onSendMessage={(p) => muts.sendMessage.mutate(p)}
        />
      </SheetDialog>
    </div>
  );
}
