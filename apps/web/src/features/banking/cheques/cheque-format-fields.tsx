import type { ChequeFormat } from '@tezaccount/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '../../../components/ui/input';
import { Select } from '../../../components/ui/select';
import type { ChequeField } from './cheque-layout';

interface FormatProps {
  format: ChequeFormat;
  onChange: (value: ChequeFormat) => void;
}

function measurement(label: string, value: number, change: (n: number) => void) {
  return (
    <Input
      label={label} type="number" step="0.1" value={Number.isFinite(value) ? value : ''}
      onChange={e => change(e.currentTarget.valueAsNumber)}
    />
  );
}

function toggle(label: string, value: boolean, change: (checked: boolean) => void) {
  return (
    <label className="inline-flex items-center gap-2 text-sm text-zinc-900 dark:text-zinc-100">
      <input type="checkbox" checked={value} onChange={e => change(e.target.checked)} className="size-4 accent-emerald-600" />
      {label}
    </label>
  );
}

export function ChequeFormatFields({ format, onChange }: FormatProps) {
  const { t } = useTranslation('banking');
  const [key, setKey] = useState<ChequeField>('date');
  const f = format.fields[key];

  function patch(value: Partial<typeof f>) {
    onChange({ ...format, fields: { ...format.fields, [key]: { ...f, ...value } } });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {measurement(t('printing.width'), format.width, width => onChange({ ...format, width }))}
        {measurement(t('printing.height'), format.height, height => onChange({ ...format, height }))}
        {measurement(t('printing.offsetX'), format.offsetX, offsetX => onChange({ ...format, offsetX }))}
        {measurement(t('printing.offsetY'), format.offsetY, offsetY => onChange({ ...format, offsetY }))}
      </div>
      <div className="grid grid-cols-2 gap-3 border-t border-zinc-950/10 pt-4 md:grid-cols-4 dark:border-white/10">
        <Select
          label={t('printing.field')} value={key} onChange={v => setKey(v as ChequeField)} options={[
            { value: 'date', label: t('drawer.chequeDate') }, { value: 'payee', label: t('printing.payee') },
            { value: 'amount', label: t('printing.figures') }, { value: 'words', label: t('printing.words') },
            { value: 'crossing', label: t('printing.crossing') }, { value: 'number', label: t('drawer.chequeNumber') },
          ]}
        />
        {measurement(t('printing.start'), f.x, x => patch({ x }))}
        {measurement(t('printing.baseline'), f.y, y => patch({ y }))}
        {measurement(t('printing.fieldWidth'), f.width, width => patch({ width }))}
        {measurement(t('printing.points'), f.size, size => patch({ size }))}
        {measurement(t('printing.rotation'), f.rotation, rotation => patch({ rotation }))}
        <Select
          label={t('printing.alignment')} value={f.align} onChange={v => patch({ align: v as typeof f.align })} options={[
            { value: 'start', label: t('printing.left') }, { value: 'middle', label: t('printing.center') },
            { value: 'end', label: t('printing.right') },
          ]}
        />
        <div className="flex flex-col justify-end gap-1">
          {toggle(t('printing.bold'), f.bold, bold => patch({ bold }))}
          {key === 'number' && toggle(t('printing.enabled'), f.enabled, enabled => patch({ enabled }))}
        </div>
      </div>
      <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-4">
        <Select
          label={t('printing.dateStyle')} value={format.dateStyle} onChange={v => onChange({ ...format, dateStyle: v as ChequeFormat['dateStyle'] })}
          options={[
            { value: 'boxed', label: t('printing.boxes') }, { value: 'slash', label: 'DD/MM/YYYY' }, { value: 'dash', label: 'DD-MM-YYYY' },
          ]}
        />
        {format.dateStyle === 'boxed' && measurement(t('printing.pitch'), format.pitch, pitch => onChange({ ...format, pitch }))}
        {toggle(t('printing.stars'), format.stars, stars => onChange({ ...format, stars }))}
        {toggle(t('printing.crossing'), format.fields.crossing.enabled, enabled => onChange({
          ...format, fields: { ...format.fields, crossing: { ...format.fields.crossing, enabled } },
        }))}
      </div>
    </div>
  );
}
