import { useDocumentPrintLabels } from './document-print-labels';
import { NamedPrintTemplates } from './named-print-templates';
import { ReportPrintDefaults } from '../reports/report-print-controls';
import { Printer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui/select';
import { Switch } from '../../components/ui/switch';
import type { SmartPreferencesDto } from './smart-settings.api';

export interface SettingsPrintDefaultsCardProps {
  prefs: SmartPreferencesDto;
  canEditAdminPolicy: boolean;
  onSave: <K extends keyof SmartPreferencesDto>(key: K, value: SmartPreferencesDto[K]) => void;
}

export function SettingsPrintDefaultsCard({ prefs, canEditAdminPolicy, onSave }: SettingsPrintDefaultsCardProps) {
  const { t } = useTranslation(['settings', 'ui']);
  const labels = useDocumentPrintLabels();
  const papers = [
    { value: 'a4', label: t('ui:voucher.a4') },
    { value: 'mini80mm', label: t('ui:voucher.thermal') },
  ];

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="mb-4 flex items-center gap-2">
        <Printer className="size-4 text-emerald-600 dark:text-emerald-400" />
        <div>
          <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">{t('features.defaults.title')}</h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('features.defaults.subtitle')}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Select
          label={t('features.defaults.invoiceTemplate')}
          value={prefs.defaultInvoiceTemplate}
          options={[
            { value: 'mini', label: t('features.defaults.templates.mini.label'), description: t('features.defaults.templates.mini.description') },
            { value: 'urdu', label: t('features.defaults.templates.urdu.label'), description: t('features.defaults.templates.urdu.description') },
            { value: 'a4_en', label: t('features.defaults.templates.a4En.label'), description: t('features.defaults.templates.a4En.description') },
          ]}
          onChange={(val) => onSave('defaultInvoiceTemplate', val as SmartPreferencesDto['defaultInvoiceTemplate'])}
        />
        <Select
          label={t('features.defaults.dateFormat')}
          value={prefs.dateFormat === 'dd/mm/yyyy' ? 'dd-mm-yyyy' : prefs.dateFormat}
          options={[
            { value: 'dd-mm-yyyy', label: t('features.defaults.dateFormats.ddmmyyyy') },
            { value: 'yyyy-mm-dd', label: t('features.defaults.dateFormats.yyyymmdd') },
          ]}
          onChange={(val) => onSave('dateFormat', val as SmartPreferencesDto['dateFormat'])}
        />
        {(['salesOrderTemplate', 'purchaseOrderTemplate', 'dispatchTemplate', 'journalTemplate'] as const).map(key => (
          <Select
            key={key}
            label={labels[key]}
            value={prefs[key] ?? 'a4'}
            options={papers}
            onChange={val => onSave(key, val === 'mini80mm' ? val : 'a4')}
          />
        ))}
        <div className="md:col-span-2">
          <Select
            label={t('features.defaults.zeroCreditLimit.label')}
            value={prefs.zeroCreditLimitPolicy ?? 'unlimited'}
            disabled={!canEditAdminPolicy}
            options={[
              {
                value: 'unlimited',
                label: t('features.defaults.zeroCreditLimit.unlimited.label'),
                description: t('features.defaults.zeroCreditLimit.unlimited.description'),
              },
              {
                value: 'block_credit',
                label: t('features.defaults.zeroCreditLimit.blockCredit.label'),
                description: t('features.defaults.zeroCreditLimit.blockCredit.description'),
              },
            ]}
            onChange={(val) => onSave('zeroCreditLimitPolicy', val as SmartPreferencesDto['zeroCreditLimitPolicy'])}
          />
          {!canEditAdminPolicy && (
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              {t('features.defaults.zeroCreditLimit.ownerOnlyHint')}
            </p>
          )}
        </div>
      </div>

      <NamedPrintTemplates templates={prefs.printTemplates ?? []} />
      <ReportPrintDefaults prefs={prefs} onSave={onSave} />
      <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-zinc-950/10 pt-4 sm:grid-cols-2 dark:border-white/10">
        <label
          htmlFor="pref-warn-oversale"
          className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 transition-colors hover:bg-zinc-50/70 dark:border-white/10 dark:hover:bg-white/[3%]"
        >
          <div>
            <p className="text-xs font-semibold text-zinc-900 dark:text-white">{t('features.defaults.warnOversale.label')}</p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('features.defaults.warnOversale.desc')}</p>
          </div>
          <Switch
            id="pref-warn-oversale"
            checked={Boolean(prefs.warnOnOversale)}
            ariaLabel={t('features.toggleAria', { name: t('features.defaults.warnOversale.label') })}
            onChange={(next) => onSave('warnOnOversale', next)}
          />
        </label>
        <label
          htmlFor="pref-round-off-sales"
          className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 transition-colors hover:bg-zinc-50/70 dark:border-white/10 dark:hover:bg-white/[3%]"
        >
          <div>
            <p className="text-xs font-semibold text-zinc-900 dark:text-white">{t('features.defaults.roundOff.label')}</p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('features.defaults.roundOff.desc')}</p>
          </div>
          <Switch
            id="pref-round-off-sales"
            checked={Boolean(prefs.roundOffSales)}
            ariaLabel={t('features.toggleAria', { name: t('features.defaults.roundOff.label') })}
            onChange={(next) => onSave('roundOffSales', next)}
          />
        </label>
        <label
          htmlFor="pref-allow-pos-credit"
          className={`flex items-center justify-between gap-3 rounded-lg border border-zinc-950/10 px-3.5 py-2.5 transition-colors sm:col-span-2 dark:border-white/10 ${
            canEditAdminPolicy ? 'cursor-pointer hover:bg-zinc-50/70 dark:hover:bg-white/[3%]' : 'opacity-75'
          }`}
        >
          <div>
            <p className="text-xs font-semibold text-zinc-900 dark:text-white">{t('features.defaults.allowPosCredit.label')}</p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{t('features.defaults.allowPosCredit.desc')}</p>
          </div>
          <Switch
            id="pref-allow-pos-credit"
            checked={prefs.allowPosCreditSales !== false}
            disabled={!canEditAdminPolicy}
            ariaLabel={t('features.toggleAria', { name: t('features.defaults.allowPosCredit.label') })}
            onChange={(next) => onSave('allowPosCreditSales', next)}
          />
        </label>
      </div>
    </div>
  );
}
