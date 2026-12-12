import { useState, type FormEvent } from 'react';
import {
  barcodeLayout, barcodeTemplateSchema, barcodeTemplatesSchema, DEFAULT_BARCODE_SHEET, type BarcodeTemplate,
} from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { Switch } from '../../components/ui/switch';
import { isTemplateConflict } from '../settings/smart-settings.api';
import { useUpdateSmartSettingsMutation } from '../settings/smart-settings.queries';
import { TemplateSaveError } from '../settings/template-save-error';

interface EditorProps {
  templates: BarcodeTemplate[];
  editingId?: string;
  onClose: (id?: string) => void;
}

const dimensions = [
  ['width', 'barcodeTemplate.width'], ['height', 'barcodeTemplate.height'], ['padding', 'barcodeTemplate.padding'],
  ['columns', 'barcodeTemplate.columns'], ['left', 'barcodeTemplate.left'], ['top', 'barcodeTemplate.top'],
  ['pitchX', 'barcodeTemplate.pitchX'], ['pitchY', 'barcodeTemplate.pitchY'],
] as const;

function PagePreview({ template }: { template: BarcodeTemplate }) {
  const { t } = useTranslation('inventory');
  const parsed = barcodeTemplateSchema.safeParse({ ...template, name: 'Preview' });
  const layout = parsed.success && barcodeLayout(parsed.data);

  if (!layout) {
    return <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('barcodeTemplate.invalid')}</p>;
  }

  return (
    <figure className="flex items-center gap-4 rounded-xl bg-zinc-100 p-3 dark:bg-zinc-800">
      <svg aria-hidden="true" viewBox={`0 0 ${layout.pageWidth} ${layout.pageHeight}`} className="h-24 w-24 shrink-0">
        <rect width={layout.pageWidth} height={layout.pageHeight} fill="white" />
        {Array.from({ length: layout.perPage }, (_, i) => (
          <rect key={i} x={template.left + (i % template.columns) * template.pitchX}
            y={template.top + Math.floor(i / template.columns) * template.pitchY}
            width={template.width} height={template.height} fill="currentColor" className="text-emerald-100" stroke="teal" />
        ))}
      </svg>
      <figcaption className="text-sm">
        <p className="font-medium">{t('barcodeTemplate.positions', { total: layout.perPage })}</p>
        <p className="font-mono-num text-xs text-zinc-600 dark:text-zinc-300">
          {layout.pageWidth} × {layout.pageHeight} mm
        </p>
      </figcaption>
    </figure>
  );
}

export function BarcodeTemplateEditor({ templates: initialTemplates, editingId, onClose }: EditorProps) {
  const { t } = useTranslation(['inventory', 'common']);
  const update = useUpdateSmartSettingsMutation();
  const [templates] = useState(initialTemplates);
  const existing = templates.find(row => row.id === editingId);
  const [draft, setDraft] = useState<BarcodeTemplate>(() => existing ?? { ...DEFAULT_BARCODE_SHEET, id: crypto.randomUUID(), name: '' });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const roll = draft.page === 'roll';
  const template = roll
    ? { ...draft, left: 0, top: 0, columns: 1, pitchX: draft.width, pitchY: draft.height }
    : draft;
  const others = templates.filter(row => row.id !== draft.id);
  const duplicate = others.some(row => row.name.toLowerCase() === draft.name.trim().toLowerCase());
  const parsed = barcodeTemplatesSchema.safeParse([...others, template]);

  function save(barcodeTemplates: BarcodeTemplate[], id: string) {
    update.mutate({ preferences: { barcodeTemplates }, expectedTemplates: { barcodeTemplates: templates } }, {
      onSuccess: () => onClose(id),
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();

    if (parsed.success && !update.isPending) {
      save(parsed.data, draft.id);
    }
  }

  if (editingId !== undefined && !existing) {
    return null;
  }

  return (
    <SheetDialog isOpen onClose={() => onClose()} title={t('barcodeTemplate.title')} subtitle={t('barcodeTemplate.guide')}>
      <TemplateSaveError error={update.error} />
      <form onSubmit={submit}>
        <fieldset className="min-w-0 space-y-4" disabled={update.isPending || isTemplateConflict(update.error)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input required maxLength={64} label={t('barcodeTemplate.name')} value={draft.name}
              onChange={e => setDraft({ ...draft, name: e.target.value })} />
            <Select label={t('barcodeTemplate.page')} value={draft.page} options={[
              { value: 'a4', label: t('barcodeTemplate.a4') }, { value: 'letter', label: t('barcodeTemplate.letter') },
              { value: 'roll', label: t('barcodeTemplate.roll') },
            ]} onChange={page => setDraft({ ...draft, page: page as BarcodeTemplate['page'] })} />
          </div>
          {duplicate && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('barcodeTemplate.duplicate')}</p>}
          <div className={roll ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-2 gap-3 sm:grid-cols-4'}>
            {dimensions.slice(0, roll ? 3 : dimensions.length).map(([field, key]) => (
              <Input key={field} type="number" label={t(key)} step={field === 'columns' ? 1 : 'any'} min={0} required
                value={Number.isFinite(draft[field]) ? draft[field] : ''}
                onChange={e => setDraft({ ...draft, [field]: e.target.valueAsNumber })} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2">
              <Switch ariaLabel={t('barcodeTemplate.barcode')} checked={draft.showBarcode} onChange={showBarcode => setDraft({ ...draft, showBarcode })} />
              {t('barcodeTemplate.barcode')}
            </label>
            <label className="flex items-center gap-2">
              <Switch ariaLabel={t('barcodeTemplate.text')} checked={draft.showText} onChange={showText => setDraft({ ...draft, showText })} />
              {t('barcodeTemplate.text')}
            </label>
          </div>
          <PagePreview template={template} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            {existing && (
              <Button variant="dangerOutline" size="sm" className="me-auto" onClick={() => {
                if (confirmDelete) {
                  save(others, '');
                } else {
                  setConfirmDelete(true);
                }
              }}>
                {confirmDelete ? t('barcodeTemplate.confirm') : t('barcodeTemplate.delete')}
              </Button>
            )}
            <Button size="sm" onClick={() => onClose()}>{t('common:actions.cancel')}</Button>
            <Button size="sm" variant="primary" type="submit" disabled={!parsed.success}>{t('barcodeTemplate.save')}</Button>
          </div>
        </fieldset>
      </form>
    </SheetDialog>
  );
}
