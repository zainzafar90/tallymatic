import { PRINT_STYLES, printTemplatesSchema, type PrintDocument, type PrintTemplate } from '@tezaccount/shared';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SECTION_PATHS } from '../../app/section-paths';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { Switch } from '../../components/ui/switch';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { usePrintTemplateLabels } from './print-template-labels';
import { isTemplateConflict } from './smart-settings.api';
import { useUpdateSmartSettingsMutation } from './smart-settings.queries';
import { TemplateSaveError } from './template-save-error';

const types = Object.keys(PRINT_STYLES) as PrintDocument[];

function TemplateEditor({ rows: initialRows, onClose }: { rows: PrintTemplate[]; onClose: () => void }) {
  const { t } = useTranslation(['settings', 'common']);
  const labels = usePrintTemplateLabels();
  const update = useUpdateSmartSettingsMutation();
  const [rows, setRows] = useState(initialRows);
  const [type, setType] = useState<PrintDocument>('SI');
  const [editing, setEditing] = useState('');
  const [name, setName] = useState('');
  const [style, setStyle] = useState<string>(PRINT_STYLES.SI[0]);
  const [isDefault, setDefault] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const matching = rows.filter(row => row.type === type);
  const styles = PRINT_STYLES[type].map(value => ({ value, label: labels.styles[value] }));

  function edit(next: PrintDocument, row?: PrintTemplate) {
    setType(next);
    setEditing(row?.id ?? '');
    setName(row?.name ?? '');
    setStyle(row?.style ?? PRINT_STYLES[next][0]);
    setDefault(row?.isDefault ?? false);
    setInvalid(false);
  }

  function save(next: unknown[]) {
    const result = printTemplatesSchema.safeParse(next);

    if (!result.success) {
      setInvalid(true);

      return;
    }

    update.mutate({ preferences: { printTemplates: result.data }, expectedTemplates: { printTemplates: rows } }, {
      onSuccess: ({ settings }) => {
        setRows(settings.preferences.printTemplates ?? []);
        edit(type);
      },
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const other = rows.filter(row => row.id !== editing)
      .map(row => isDefault && row.type === type ? { ...row, isDefault: false } : row);

    save([...other, { id: editing || crypto.randomUUID(), type, name, style, isDefault, active: true }]);
  }

  return (
    <SheetDialog isOpen onClose={onClose} title={t('namedPrint.title')} subtitle={t('namedPrint.help')}>
      <TemplateSaveError error={update.error} />
      <fieldset disabled={update.isPending || isTemplateConflict(update.error)} className="min-w-0 space-y-4">
        <Select
          label={t('namedPrint.type')} value={type} searchable={false}
          options={types.map(value => ({ value, label: labels.types[value] }))}
          onChange={value => edit(value as PrintDocument)}
        />
        <form className="space-y-3 rounded-xl border border-zinc-950/10 p-3 dark:border-white/10" onSubmit={submit}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              label={t('namedPrint.name')} value={name} maxLength={64} required
              onChange={event => {
                setName(event.target.value);
                setInvalid(false);
              }}
            />
            <Select label={t('namedPrint.style')} value={style} options={styles} onChange={setStyle} />
          </div>
          {invalid && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('namedPrint.invalid')}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={isDefault} ariaLabel={t('namedPrint.default')} onChange={setDefault} />
              {t('namedPrint.default')}
            </label>
            <div className="flex gap-2">
              {editing && <Button size="sm" onClick={() => edit(type)}>{t('common:actions.cancel')}</Button>}
              <Button size="sm" type="submit" variant="primary" disabled={!name.trim()}>
                {editing ? t('common:actions.saveChanges') : t('namedPrint.add')}
              </Button>
            </div>
          </div>
        </form>
        {matching.length === 0 && <p className="text-sm text-zinc-500 dark:text-zinc-400">{t('namedPrint.empty')}</p>}
        <ul className="divide-y divide-zinc-950/10 dark:divide-white/10">
          {matching.map(row => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium wrap-anywhere">{row.name}</p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {labels.styles[row.style]} · {row.active ? t('namedPrint.active') : t('namedPrint.archived')}
                  {row.isDefault && <strong className="text-emerald-700 dark:text-emerald-300"> · {t('namedPrint.default')}</strong>}
                </p>
              </div>
              <div className="flex gap-2">
                {row.active && <Button size="xs" onClick={() => edit(type, row)}>{t('common:actions.edit')}</Button>}
                <Button
                  size="xs" disabled={Boolean(editing)}
                  onClick={() => save(rows.map(other => other.id === row.id ? { ...row, active: !row.active, isDefault: false } : other))}
                >
                  {row.active ? t('namedPrint.archive') : t('namedPrint.restore')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </fieldset>
      <div className="mt-4 flex justify-end">
        <Button size="sm" disabled={update.isPending} onClick={onClose}>{t('common:actions.close')}</Button>
      </div>
    </SheetDialog>
  );
}

export function NamedPrintTemplates({ templates }: { templates: PrintTemplate[] }) {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState(false);
  const session = useSessionQuery().data;

  if (!hasSessionPermission(session, 'org_profile', 'modify')) {
    return null;
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-zinc-950/10 pt-4 dark:border-white/10">
      <Button size="sm" onClick={() => setOpen(true)}>{t('namedPrint.title')}</Button>
      {hasSessionPermission(session, 'barcode_labels', 'view') && (
        <a className="text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-300" href={SECTION_PATHS['inventory-barcodes'] + '?barcodeEditor=1'}>
          {t('namedPrint.barcodes')}
        </a>
      )}
      {open && <TemplateEditor rows={templates} onClose={() => setOpen(false)} />}
    </div>
  );
}
