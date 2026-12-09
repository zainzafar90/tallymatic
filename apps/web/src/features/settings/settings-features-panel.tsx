import { Check, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Switch } from '../../components/ui/switch';
import { useSessionQuery } from '../auth/auth.queries';
import { SettingsPrintDefaultsCard } from './settings-print-defaults-card';
import type { SmartModulesDto, SmartPreferencesDto } from './smart-settings.api';
import { useSmartSettings, useUpdateSmartSettingsMutation } from './smart-settings.queries';
import { apiErrorMessage } from '../../app/api-error-message';

const MODULE_KEYS: Array<keyof SmartModulesDto> = [
  'workforce',
  'priceLists',
  'chequePrinting',
  'pos',
  'projects',
  'manufacturing',
  'fixedAssets',
  'fx',
  'quotations',
  'orders',
  'purchaseOrders',
  'pdc',
  'divisions',
  'warranty',
];

export function SettingsFeaturesPanel() {
  const { t } = useTranslation(['settings', 'common']);
  const { data, isPending } = useSmartSettings();
  const session = useSessionQuery().data;
  const updateMut = useUpdateSmartSettingsMutation();
  const modules = data?.modules;
  const prefs = data?.preferences;
  const canEditAdminPolicy = session?.actorRole === 'owner' || Boolean(session?.isOrgAdmin);

  function toggleModule(key: keyof SmartModulesDto, next: boolean) {
    if (!modules) {
      return;
    }

    updateMut.mutate(
      { modules: { [key]: next } },
      {
        onError: (err) => toast.error(apiErrorMessage(err)),
      }
    );
  }

  function savePreference<K extends keyof SmartPreferencesDto>(key: K, value: SmartPreferencesDto[K]) {
    updateMut.mutate(
      { preferences: { [key]: value } },
      {
        onError: (err) => toast.error(apiErrorMessage(err)),
      }
    );
  }

  if (isPending || !modules || !prefs) {
    return (
      <div className="rounded-xl border border-zinc-950/10 bg-white p-6 text-sm text-zinc-500 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-400">
        {t('features.loading')}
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
              <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('features.modules.title')}</h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {t('features.modules.subtitle')}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="size-3.5" />
            {updateMut.isPending ? t('common:states.saving') : t('features.modules.synced')}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {MODULE_KEYS.map((key) => {
            const isEnabled = Boolean(modules[key]);
            const label = t(`features.items.${key}.label`);
            const desc = t(`features.items.${key}.desc`);
            const switchId = `module-switch-${key}`;

            return (
              <label
                key={key}
                htmlFor={switchId}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 transition-colors hover:bg-zinc-50/70 dark:border-white/10 dark:hover:bg-white/[3%]"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-950 dark:text-white">{label}</p>
                  <p className="mt-0.5 truncate text-[11px] text-zinc-500 dark:text-zinc-400" title={`${desc} (${t(`features.items.${key}.hint`)})`}>
                    {desc}
                  </p>
                </div>
                <Switch
                  id={switchId}
                  checked={isEnabled}
                  ariaLabel={t('features.toggleAria', { name: label })}
                  onChange={(next) => toggleModule(key, next)}
                />
              </label>
            );
          })}
        </div>
      </div>

      <SettingsPrintDefaultsCard prefs={prefs} canEditAdminPolicy={canEditAdminPolicy} onSave={savePreference} />
    </div>
  );
}
