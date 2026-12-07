import { useState } from 'react';
import { Plug, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { SectionHeader } from '../../components/ui/section-header';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { IntegrationDrawer } from './integration-drawer';
import { OctalImportDrawer } from './octal-import-drawer';
import { usePlatformMutations, usePlatformOverview } from './platform.queries';

const ADDON_LIST = [
  { key: 'addon_analytical', label: '63 Analytical 12-Month Pivots' },
  { key: 'addon_shopify', label: 'Shopify Store Webhook Sync' },
  { key: 'addon_whatsapp', label: 'WhatsApp / SMS Reminders' },
  { key: 'addon_online_payments', label: 'Online Payment Links' },
  { key: 'addon_fbr_live', label: 'FBR PRAL Digital Invoicing' },
] as const;

export function PlatformPage() {
  const { t } = useLocale();
  const query = usePlatformOverview();
  const [drawer, setDrawer] = useState<'none' | 'import' | 'integration'>('none');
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
    return <div className="py-10 text-center text-sm text-zinc-500">Loading SaaS platform &amp; integrations...</div>;
  }

  if (query.isError || !query.data) {
    return <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700">Failed to load platform controls.</div>;
  }

  const d = query.data;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Plans, Migration Wizard & Integrations Hub"
        subtitle="Manage subscription entitlements, bulk-import CSV datasets (COA, parties, price lists, opening balances & FIFO stock), and connect Shopify / WhatsApp / Payments."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="outline" onClick={() => setDrawer('integration')}>
              <Plug className="size-3.5" /> Connectors &amp; Messaging
            </Button>
            <Button size="xs" variant="primary" onClick={() => setDrawer('import')}>
              <Upload className="size-3.5" /> Migration Importer (CSV)
            </Button>
          </div>
        }
      />

      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Active Subscription Tier</h3>
            <p className="text-xs text-zinc-500">Directly governs upfront Report Center entitlements &amp; API execution gates.</p>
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
                  {plan.monthlyPrice === 0 ? 'Custom / Unlocked' : `${formatCurrency(plan.monthlyPrice, t.currencyPrefix)}/mo`}
                </p>
                <p className="mt-0.5 text-[11px] text-zinc-500">{plan.maxUsers} users · {plan.maxLocations} locs</p>
                <Button
                  size="xs"
                  variant={isActive ? 'dark' : 'outline'}
                  disabled={isActive || muts.updatePlan.isPending}
                  className="mt-2 w-full"
                  onClick={() => muts.updatePlan.mutate({ planCode: plan.code, billingCycle: 'monthly' })}
                >
                  {isActive ? 'Current Plan' : 'Switch Tier'}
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
                {enabled ? '✓ ' : '+ '}{addon.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Connected Integrations</h3>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {d.integrations.length === 0 ? (
              <p className="py-4 text-center text-xs text-zinc-500">No connectors configured yet.</p>
            ) : (
              d.integrations.map((i) => (
                <div key={i.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <p className="font-semibold">{i.displayName}</p>
                    <p className="text-[11px] text-zinc-500">{i.provider}{i.hasWebhookSecret ? ' · HMAC Ready' : ''}</p>
                  </div>
                  <Badge color={i.enabled ? 'emerald' : 'zinc'}>{i.status}</Badge>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Octal CSV Import History</h3>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {d.importBatches.length === 0 ? (
              <p className="py-4 text-center text-xs text-zinc-500">No migration imports run yet.</p>
            ) : (
              d.importBatches.map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <p className="font-semibold">{b.entityType}</p>
                    <p className="font-mono-num text-[11px] text-zinc-500">{b.importedRows}/{b.totalRows} rows</p>
                  </div>
                  <Badge color={b.status === 'imported' ? 'emerald' : 'sky'}>{b.status}</Badge>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Portal Payments &amp; Messages</h3>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {d.portalPayments.map((p) => (
              <div key={p.id} className="flex items-center justify-between py-2 text-xs">
                <span><strong>{p.customerName}</strong> · {p.referenceNo}</span>
                <Badge color="emerald">{formatCurrency(p.amount, t.currencyPrefix)}</Badge>
              </div>
            ))}
            {d.outboundMessages.slice(0, 5).map((m) => (
              <div key={m.id} className="flex items-center justify-between py-2 text-xs">
                <span className="truncate">{m.channel.toUpperCase()} → {m.recipient}</span>
                <Badge color="sky">{m.status}</Badge>
              </div>
            ))}
            {d.portalPayments.length === 0 && d.outboundMessages.length === 0 && (
              <p className="py-4 text-center text-xs text-zinc-500">No portal notifications or messages yet.</p>
            )}
          </div>
        </div>
      </div>

      <SheetDialog isOpen={drawer === 'import'} onClose={() => setDrawer('none')} title="Data Migration Importer (CSV)">
        <OctalImportDrawer
          isSubmitting={muts.importData.isPending}
          lastResult={muts.importData.data?.import ?? null}
          onRunImport={(p) => muts.importData.mutate(p)}
        />
      </SheetDialog>

      <SheetDialog isOpen={drawer === 'integration'} onClose={() => setDrawer('none')} title="Integrations & Outbound Messaging">
        <IntegrationDrawer
          isSubmitting={muts.saveIntegration.isPending || muts.sendMessage.isPending}
          onSaveIntegration={(p) => muts.saveIntegration.mutate(p)}
          onSendMessage={(p) => muts.sendMessage.mutate(p)}
        />
      </SheetDialog>
    </div>
  );
}
