import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SECTION_LABELS } from '../../app/section-labels';
import { Button } from '../../components/ui/button';
import { MultiSelect, summarizeSelection } from '../../components/ui/multi-select';
import { Select } from '../../components/ui/select';
import { canViewPurchaseAmounts } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { useColumnLayout } from './register-columns';
import { allowedRegisters, sectionOf, useRegisterFields, type RegisterField } from './register-fields';
import type { Register } from './view-preferences';

interface RegisterSummaryProps {
  surface: Register;
  title: string;
  fields: RegisterField[];
  labels: string[];
  visibility: string;
}

function RegisterSummary({ surface, title, fields, labels, visibility }: RegisterSummaryProps) {
  const { t } = useTranslation('ui');
  const { editor, settings } = useColumnLayout(surface, fields);
  const rows = fields.filter(({ key, label }) => {
    const hidden = settings[key]?.hidden ?? false;

    return (!labels.length || labels.includes(label)) && (!visibility || (visibility === 'hidden') === hidden);
  });

  if (!rows.length) {
    return null;
  }

  return (
    <section aria-label={title} className="rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900">
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">{title}</h3>
        {editor}
      </div>
      <table className="w-full table-fixed text-start text-xs text-zinc-700 dark:text-zinc-300">
        <thead className="bg-zinc-50 text-zinc-600 dark:bg-white/5 dark:text-zinc-300">
          <tr>
            <th className="px-3 py-2 text-start">{t('views.field')}</th>
            <th className="px-2 py-2 text-start">{t('views.customLabel')}</th>
            <th className="w-20 px-3 py-2 text-end">{t('views.customWidth')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/10">
          {rows.map(({ key, label }) => (
            <tr key={key}>
              <th className="wrap-anywhere px-3 py-2 text-start font-medium">
                {label}
                {settings[key]?.hidden && <span className="ms-1 rounded bg-zinc-100 px-1 text-xs dark:bg-white/10">{t('views.hidden')}</span>}
              </th>
              <td className="wrap-anywhere px-2 py-2">{settings[key]?.label || '—'}</td>
              <td className="px-3 py-2 text-end tabular-nums">{settings[key]?.width ?? t('views.auto')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function RegisterColumnsPanel() {
  const { t } = useTranslation(['ui', 'nav', 'settings']);
  const { t: nav } = useTranslation('nav');
  const { data: session } = useSessionQuery();
  const fieldsFor = useRegisterFields();
  const [modules, setModules] = useState<string[]>([]);
  const [fields, setFields] = useState<string[]>([]);
  const [visibility, setVisibility] = useState('');
  const hideCost = !canViewPurchaseAmounts(session);
  const allowed = allowedRegisters(session).map(surface => ({
    value: surface, label: nav(SECTION_LABELS[sectionOf(surface)].titleKey),
    fields: fieldsFor(surface, hideCost),
  }));
  const selected = modules.filter(value => allowed.some(module => module.value === value));
  const registers = allowed.filter(module => !selected.length || selected.includes(module.value));
  const names = [...new Set(registers.flatMap(module => module.fields.map(field => field.label)))].sort();
  const labels = fields.filter(value => names.includes(value));
  const clearLabel = t('nav:trade.clear');
  const countLabel = (count: number) => t('nav:trade.selected', { count });
  const visibilityOptions = [
    { value: '', label: t('views.all') }, { value: 'visible', label: t('views.shown') }, { value: 'hidden', label: t('views.hidden') },
  ];
  const visibilityLabel = visibilityOptions.find(option => option.value === visibility)?.label;
  const fieldOptions = names.map(value => ({ value, label: value }));
  const registerLabel = summarizeSelection(selected, allowed, t('views.allModules'), countLabel);
  const fieldLabel = summarizeSelection(labels, fieldOptions, t('views.allFields'), countLabel);

  function reset() {
    setModules([]);
    setFields([]);
    setVisibility('');
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-zinc-950 dark:text-white">{t('settings:hub.tabs.columns')}</h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{t('views.local')}</p>
      </div>
      <div className="grid items-end gap-2 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
        <Select label={t('views.visibility')} value={visibility} onChange={setVisibility} clearable={false}
          ariaLabel={t('views.visibility') + ' ' + visibilityLabel} options={visibilityOptions} />
        <div className="min-w-0 space-y-1.5">
          <p className="text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-zinc-200">{t('views.modules')}</p>
          <MultiSelect ariaLabel={t('views.modules') + ' ' + registerLabel} allLabel={t('views.allModules')} value={selected} options={allowed}
            countLabel={countLabel} clearLabel={clearLabel} onChange={setModules} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <p className="text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-zinc-200">{t('views.fields')}</p>
          <MultiSelect ariaLabel={t('views.fields') + ' ' + fieldLabel} allLabel={t('views.allFields')} value={labels}
            options={fieldOptions} countLabel={countLabel} clearLabel={clearLabel} onChange={setFields} />
        </div>
        <Button variant="ghost" size="sm" onClick={reset}>{clearLabel}</Button>
      </div>
      <div className="space-y-3">
        {registers.map(({ value, label, fields }) => (
          <RegisterSummary key={value} surface={value} fields={fields} title={label} labels={labels} visibility={visibility} />
        ))}
        <p role="status" className="hidden py-8 text-center text-sm text-zinc-600 only:block dark:text-zinc-300">{t('views.noMatches')}</p>
      </div>
    </div>
  );
}
