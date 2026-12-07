import { BookOpen, Globe, Plug, Printer, Scale, ShieldCheck, Sliders, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import type { AppSection, NavigateFn } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { BranchesCard } from './branches-card';
import { CompanyProfileCard } from './company-profile-card';
import type { SmartModulesDto, SmartPreferencesDto } from './smart-settings.api';
import { useSmartSettings, useUpdateSmartSettingsMutation } from './smart-settings.queries';

export interface SettingsHubPageProps {
  onNavigate: NavigateFn;
}

const MODULE_META: Array<{ key: keyof SmartModulesDto; label: string; desc: string; group: string }> = [
  { key: 'divisions', label: 'Multi-Division Tranches', desc: 'Split one customer bill across shop divisions without duplicate party accounts', group: 'Core Trading' },
  { key: 'priceLists', label: 'Wholesale Price Lists', desc: 'Custom per-customer product rate sheets with automatic discount override', group: 'Core Trading' },
  { key: 'warranty', label: 'Shelf-Warranty & RMA', desc: 'Dual-clock supplier warranty expiry tracking and customer claim clearing', group: 'Core Trading' },
  { key: 'workforce', label: 'Workforce & Recurring', desc: 'Salesperson targets, commissions, and recurring automated billing', group: 'Core Trading' },
  { key: 'pos', label: 'POS Thermal Counter', desc: 'Fast barcode walk-in counter screen with cash drawer sessions', group: 'Optional Modules' },
  { key: 'projects', label: 'Projects & Budgets', desc: 'Project-level P&L tagging and fiscal budget variance monitoring', group: 'Optional Modules' },
  { key: 'manufacturing', label: 'Manufacturing & Import LC', desc: 'Bill of Materials assemblies, landed cost capitalization, and LCs', group: 'Optional Modules' },
  { key: 'fixedAssets', label: 'Fixed Assets Register', desc: 'Asset capitalization, SLM/WDV depreciation runs, and disposals', group: 'Optional Modules' },
  { key: 'fx', label: 'Multi-Currency FX', desc: '148-currency exchange rates and period-end revaluation journals', group: 'Optional Modules' },
];

const ADMIN_LINKS: Array<{ section: AppSection; title: string; desc: string; icon: typeof BookOpen }> = [
  { section: 'accounting', title: 'Chart of Accounts & Journals', desc: 'Manage nominal codes, manual JVs, and Trial Balance', icon: BookOpen },
  { section: 'masters', title: 'Business Divisions & Directory', desc: 'Configure profit-and-cash divisions, customers, suppliers, and products', icon: Sliders },
  { section: 'governance', title: 'Users, Roles & Lock Date', desc: '124-scope permissions, period lock policies, and audit trail', icon: ShieldCheck },
  { section: 'tax', title: 'Taxes & FBR IRIS', desc: 'GST/WHT tax rates, fiscal mode switch, and IRIS Annex H1/J exports', icon: Scale },
  { section: 'fx', title: 'Currencies & FX Rates', desc: 'Configure foreign exchange rates and revaluation', icon: Globe },
  { section: 'platform', title: 'CSV Import, Integrations & Plans', desc: 'Bulk CSV migration, WhatsApp/Shopify links, and workspace plan', icon: Plug },
];

export function SettingsHubPage({ onNavigate }: SettingsHubPageProps) {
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
      toast.success(next ? 'Module enabled in sidebar' : 'Module hidden from sidebar');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  async function savePreference<K extends keyof SmartPreferencesDto>(key: K, value: SmartPreferencesDto[K]) {
    try {
      await updateMut.mutateAsync({ preferences: { [key]: value } });
      toast.success('Workspace preference saved');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Company Settings & Smart Modules"
        subtitle="Configure company letterhead, FBR fiscal mode, and toggle only the modules your business uses."
        actions={<Badge color="emerald">Saved per organization</Badge>}
      />

      <CompanyProfileCard />
      <BranchesCard />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-zinc-950/10 bg-white p-5 lg:col-span-2 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="mb-4 flex items-center gap-2">
            <Sparkles className="size-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Smart Module Visibility</h2>
          </div>
          <div className="divide-y divide-zinc-950/5 dark:divide-white/10">
            {MODULE_META.map((item) => {
              const checked = Boolean(modules?.[item.key]);

              return (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-zinc-950 dark:text-white">{item.label}</span>
                      <Badge color={item.group === 'Core Trading' ? 'zinc' : 'sky'} className="text-[11px]">
                        {item.group}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{item.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={updateMut.isPending}
                    onChange={() => void toggleModule(item.key)}
                    className="size-4 shrink-0 cursor-pointer rounded border-zinc-300 accent-emerald-600"
                  />
                </label>
              );
            })}
          </div>
        </div>

        <div className="space-y-6">
          <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
            <div className="mb-4 flex items-center gap-2">
              <Printer className="size-4 text-zinc-700 dark:text-zinc-300" />
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Print & Invoice Defaults</h2>
            </div>
            <div className="space-y-4">
              <Select
                label="Default Invoice Template"
                value={prefs?.defaultInvoiceTemplate ?? 'mini'}
                options={[
                  { value: 'mini', label: 'Mini Slip (80mm Counter)', description: 'Fast thermal/compact counter bill' },
                  { value: 'urdu', label: 'Urdu RTL Invoice', description: 'Right-to-left Urdu shop print' },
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
              <label className="flex cursor-pointer items-center justify-between gap-3 pt-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Warn on low/negative stock</span>
                <input
                  type="checkbox"
                  checked={Boolean(prefs?.warnOnOversale)}
                  disabled={updateMut.isPending}
                  onChange={() => void savePreference('warnOnOversale', !prefs?.warnOnOversale)}
                  className="size-4 cursor-pointer accent-emerald-600"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Round off sales totals</span>
                <input
                  type="checkbox"
                  checked={Boolean(prefs?.roundOffSales)}
                  disabled={updateMut.isPending}
                  onChange={() => void savePreference('roundOffSales', !prefs?.roundOffSales)}
                  className="size-4 cursor-pointer accent-emerald-600"
                />
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
            <div className="mb-3 flex items-center gap-2">
              <Sliders className="size-4 text-zinc-700 dark:text-zinc-300" />
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">System Administration</h2>
            </div>
            <div className="space-y-1.5">
              {ADMIN_LINKS.map((link) => {
                const Icon = link.icon;

                return (
                  <button
                    key={link.section}
                    type="button"
                    onClick={() => onNavigate(link.section)}
                    className="flex w-full cursor-pointer items-start gap-3 rounded-lg p-2.5 text-start transition hover:bg-zinc-950/5 dark:hover:bg-white/5"
                  >
                    <Icon className="mt-0.5 size-4 shrink-0 text-zinc-500 dark:text-zinc-400" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-900 dark:text-white">{link.title}</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{link.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
