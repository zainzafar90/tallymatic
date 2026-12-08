import { Check, Printer, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Select } from '../../components/ui/select';
import { Switch } from '../../components/ui/switch';
import type { SmartModulesDto, SmartPreferencesDto } from './smart-settings.api';
import { useSmartSettings, useUpdateSmartSettingsMutation } from './smart-settings.queries';

interface ModuleToggleItem {
  key: keyof SmartModulesDto;
  label: string;
  desc: string;
  sidebarHint: string;
}

const MODULE_TOGGLES: ModuleToggleItem[] = [
  { key: 'workforce', label: 'Workforce', desc: 'Employees, sales targets, and recurring schedules', sidebarHint: 'Workforce menu' },
  { key: 'priceLists', label: 'Price Lists', desc: 'Custom wholesale rate sheets per customer', sidebarHint: 'Inventory → Price Lists' },
  { key: 'chequePrinting', label: 'Cheque Printing & PDCs', desc: 'Post-dated cheques and cheque book registers', sidebarHint: 'Accounts → Cheques & PDCs' },
  { key: 'pos', label: 'POS Invoices & Counter', desc: 'Fast barcode walk-in counter with cash drawer', sidebarHint: 'Sales → POS Counter' },
  { key: 'projects', label: 'Projects & Budgets', desc: 'Project profit tracking and monthly budgets', sidebarHint: 'Accounts → Projects & Budgets' },
  { key: 'manufacturing', label: 'Manufacturing & Imports', desc: 'BOM assembly jobs, landed costs, and LCs', sidebarHint: 'Inventory → Manufacturing' },
  { key: 'fixedAssets', label: 'Fixed Assets', desc: 'Asset register, depreciation, and disposals', sidebarHint: 'Accounts → Fixed Assets' },
  { key: 'fx', label: 'Foreign Currencies', desc: 'Multi-currency rates and period revaluation', sidebarHint: 'Accounts → Foreign Currencies' },
  { key: 'divisions', label: 'Customer Ledger & Divisions', desc: 'Split one customer bill across shop divisions', sidebarHint: 'Sales → Customer Ledger' },
  { key: 'warranty', label: 'Stock Warranty & Claims', desc: 'Supplier shelf-warranty expiry and customer claims', sidebarHint: 'Inventory → Warranty & Claims' },
];

export function SettingsFeaturesPanel() {
  const { data, isPending } = useSmartSettings();
  const updateMut = useUpdateSmartSettingsMutation();
  const modules = data?.modules;
  const prefs = data?.preferences;

  function toggleModule(item: ModuleToggleItem, next: boolean) {
    if (!modules) {
      return;
    }

    updateMut.mutate(
      { modules: { [item.key]: next } },
      {
        onError: (err) => toast.error((err as Error).message),
      }
    );
  }

  function savePreference<K extends keyof SmartPreferencesDto>(key: K, value: SmartPreferencesDto[K]) {
    updateMut.mutate(
      { preferences: { [key]: value } },
      {
        onError: (err) => toast.error((err as Error).message),
      }
    );
  }

  if (isPending || !modules || !prefs) {
    return (
      <div className="rounded-xl border border-zinc-950/10 bg-white p-6 text-sm text-zinc-500 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-400">
        Loading smart settings...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="size-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Modules &amp; Sidebar Visibility</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Changes apply immediately to your sidebar. Turn off anything you do not use.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="size-3.5" />
            {updateMut.isPending ? 'Saving...' : 'Synced'}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {MODULE_TOGGLES.map((item) => {
            const isEnabled = Boolean(modules[item.key]);

            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 transition-colors hover:bg-zinc-50/70 dark:border-white/10 dark:hover:bg-white/[3%]"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-950 dark:text-white">{item.label}</p>
                  <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400" title={`${item.desc} (${item.sidebarHint})`}>
                    {item.desc}
                  </p>
                </div>
                <Switch
                  checked={isEnabled}
                  ariaLabel={`Toggle ${item.label}`}
                  onChange={(next) => toggleModule(item, next)}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-4 flex items-center gap-2">
          <Printer className="size-4 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Sales &amp; Print Defaults</h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">Default invoice layout, date format, and checkout safeguards.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Select
            label="Default Invoice Template"
            value={prefs.defaultInvoiceTemplate}
            options={[
              { value: 'mini', label: 'Mini Slip (80mm)', description: 'Compact receipt' },
              { value: 'urdu', label: 'Urdu Invoice (RTL)', description: 'Urdu shop print' },
              { value: 'a4_en', label: 'A4 English', description: 'Formal A4 layout' },
            ]}
            onChange={(val) => savePreference('defaultInvoiceTemplate', val as SmartPreferencesDto['defaultInvoiceTemplate'])}
          />
          <Select
            label="Date Display Format"
            value={prefs.dateFormat}
            options={[
              { value: 'dd/mm/yyyy', label: 'DD/MM/YYYY (Pakistan / UK)' },
              { value: 'yyyy-mm-dd', label: 'YYYY-MM-DD (ISO Standard)' },
            ]}
            onChange={(val) => savePreference('dateFormat', val as SmartPreferencesDto['dateFormat'])}
          />
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-zinc-950/10 pt-4 sm:grid-cols-2 dark:border-white/10">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 dark:border-white/10">
            <div>
              <p className="text-xs font-semibold text-zinc-900 dark:text-white">Warning on Over-Sale</p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Alert when selling more than stock on hand</p>
            </div>
            <Switch
              checked={Boolean(prefs.warnOnOversale)}
              ariaLabel="Toggle Warning on Over-Sale"
              onChange={(next) => savePreference('warnOnOversale', next)}
            />
          </div>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 dark:border-white/10">
            <div>
              <p className="text-xs font-semibold text-zinc-900 dark:text-white">Round Off Sales</p>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Round invoice totals to the nearest whole rupee</p>
            </div>
            <Switch
              checked={Boolean(prefs.roundOffSales)}
              ariaLabel="Toggle Round Off Sales"
              onChange={(next) => savePreference('roundOffSales', next)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
