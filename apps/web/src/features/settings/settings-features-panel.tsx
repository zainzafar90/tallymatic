import { BookOpen, Globe, Printer, Scale, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import type { AppSection, NavigateFn } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Select } from '../../components/ui/select';
import type { SmartModulesDto, SmartPreferencesDto } from './smart-settings.api';
import { useSmartSettings, useUpdateSmartSettingsMutation } from './smart-settings.queries';

export interface SettingsFeaturesPanelProps {
  onNavigate: NavigateFn;
}

const MODULE_META: Array<{ key: keyof SmartModulesDto; label: string; desc: string; group: string }> = [
  { key: 'divisions', label: 'Multi-Division Billing', desc: 'Split one customer bill across shop divisions without duplicate accounts', group: 'Core Trading' },
  { key: 'priceLists', label: 'Wholesale Price Lists', desc: 'Custom per-customer product rate sheets with automatic pricing', group: 'Core Trading' },
  { key: 'warranty', label: 'Stock Warranty & Claims', desc: 'Track supplier warranty expiry and customer replacement claims', group: 'Core Trading' },
  { key: 'workforce', label: 'Sales Team & Recurring Bills', desc: 'Salesperson targets, commissions, and automated recurring entries', group: 'Core Trading' },
  { key: 'pos', label: 'POS Thermal Counter', desc: 'Fast barcode walk-in counter screen with cash drawer sessions', group: 'Optional' },
  { key: 'projects', label: 'Projects & Budgets', desc: 'Project profit tracking and monthly budget variance alerts', group: 'Optional' },
  { key: 'manufacturing', label: 'Manufacturing & Imports', desc: 'Product assembly recipes, import shipping costs, and letters of credit', group: 'Optional' },
  { key: 'fixedAssets', label: 'Fixed Assets', desc: 'Equipment register, monthly depreciation runs, and asset sales', group: 'Optional' },
  { key: 'fx', label: 'Foreign Currencies', desc: 'Multi-currency exchange rates and period-end revaluation', group: 'Optional' },
];

const QUICK_AREAS: Array<{ section: AppSection; title: string; desc: string; icon: typeof BookOpen }> = [
  { section: 'accounting', title: 'Chart of Accounts & Journals', desc: 'Manage income, expense, asset accounts and manual journal entries', icon: BookOpen },
  { section: 'tax', title: 'Tax Rates & FBR Filing', desc: 'Sales tax, withholding tax rates, and FBR Annex H1 / J exports', icon: Scale },
  { section: 'fx', title: 'Foreign Currencies & Rates', desc: 'Exchange rates and currency revaluation entries', icon: Globe },
];

export function SettingsFeaturesPanel({ onNavigate }: SettingsFeaturesPanelProps) {
  const { data } = useSmartSettings();
  const updateMut = useUpdateSmartSettingsMutation();
  const modules = data?.modules;
  const prefs = data?.preferences;

  async function toggleModule(key: keyof SmartModulesDto) {
    if (!modules) {
      return;
    }

    const next = !modules[key];

    try {
      await updateMut.mutateAsync({ modules: { [key]: next } });
      toast.success(next ? 'Feature turned on in sidebar' : 'Feature hidden from sidebar');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function savePreference<K extends keyof SmartPreferencesDto>(key: K, value: SmartPreferencesDto[K]) {
    try {
      await updateMut.mutateAsync({ preferences: { [key]: value } });
      toast.success('Preference saved');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-4 flex items-center gap-2">
          <Printer className="size-4 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Print &amp; Invoice Defaults</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Applies across new invoices, PDF prints, and date displays.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Select
            label="Default Invoice Template"
            value={prefs?.defaultInvoiceTemplate ?? 'mini'}
            options={[
              { value: 'mini', label: 'Mini Slip (80mm Counter)', description: 'Fast compact receipt layout' },
              { value: 'urdu', label: 'Urdu Right-to-Left Invoice', description: 'Urdu shop print format' },
              { value: 'a4_en', label: 'A4 English Standard', description: 'Formal corporate A4 layout' },
            ]}
            onChange={(val) => void savePreference('defaultInvoiceTemplate', val as SmartPreferencesDto['defaultInvoiceTemplate'])}
          />
          <Select
            label="Date Display Format"
            value={prefs?.dateFormat ?? 'dd/mm/yyyy'}
            options={[
              { value: 'dd/mm/yyyy', label: 'DD/MM/YYYY (Pakistan / UK)' },
              { value: 'yyyy-mm-dd', label: 'YYYY-MM-DD (ISO Standard)' },
            ]}
            onChange={(val) => void savePreference('dateFormat', val as SmartPreferencesDto['dateFormat'])}
          />
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-zinc-950/10 pt-4 sm:grid-cols-2 dark:border-white/10">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 dark:border-white/10">
            <div>
              <p className="text-xs font-semibold text-zinc-900 dark:text-white">Warn on Low or Negative Stock</p>
              <p className="text-[11px] text-zinc-500">Show an alert when selling more than stock on hand</p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(prefs?.warnOnOversale)}
              disabled={updateMut.isPending}
              onChange={() => void savePreference('warnOnOversale', !prefs?.warnOnOversale)}
              className="size-4 shrink-0 cursor-pointer accent-emerald-600"
            />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 dark:border-white/10">
            <div>
              <p className="text-xs font-semibold text-zinc-900 dark:text-white">Round Off Sales Totals</p>
              <p className="text-[11px] text-zinc-500">Round invoice totals to the nearest whole rupee</p>
            </div>
            <input
              type="checkbox"
              checked={Boolean(prefs?.roundOffSales)}
              disabled={updateMut.isPending}
              onChange={() => void savePreference('roundOffSales', !prefs?.roundOffSales)}
              className="size-4 shrink-0 cursor-pointer accent-emerald-600"
            />
          </label>
        </div>
      </div>

      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-4 flex items-center gap-2">
          <Sparkles className="size-4 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Visible Features</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Turn off sections your business does not use to keep the sidebar focused.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {MODULE_META.map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-zinc-950/10 p-3 hover:bg-zinc-50 dark:border-white/10 dark:hover:bg-white/5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-zinc-950 dark:text-white">{item.label}</span>
                  <Badge color={item.group === 'Core Trading' ? 'zinc' : 'sky'} className="text-[10px]">{item.group}</Badge>
                </div>
                <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={Boolean(modules?.[item.key])}
                disabled={updateMut.isPending}
                onChange={() => void toggleModule(item.key)}
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-emerald-600"
              />
            </label>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {QUICK_AREAS.map((area) => {
          const Icon = area.icon;

          return (
            <button
              key={area.section}
              type="button"
              onClick={() => onNavigate(area.section)}
              className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-950/10 bg-white p-4 text-start transition hover:border-emerald-500/40 dark:border-white/10 dark:bg-zinc-900/60"
            >
              <Icon className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div>
                <p className="text-xs font-semibold text-zinc-950 dark:text-white">{area.title}</p>
                <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">{area.desc}</p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
