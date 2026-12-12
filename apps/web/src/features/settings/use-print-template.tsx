import type { PrintDocument } from '@tezaccount/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui/select';
import { usePrintTemplateLabels } from './print-template-labels';
import { useSmartSettings } from './smart-settings.queries';

export function usePrintTemplate(type?: PrintDocument, manual = false) {
  const { t } = useTranslation('settings');
  const labels = usePrintTemplateLabels();
  const settings = useSmartSettings(Boolean(type));
  const [choice, setChoice] = useState<string>();
  const rows = settings.data?.preferences.printTemplates?.filter(row => row.active && row.type === type) ?? [];
  const selected = rows.find(row => choice === undefined ? !manual && row.isDefault : row.id === choice);
  const selector = rows.length > 0 && (
    <Select
      label={t('namedPrint.copy')} value={selected?.id ?? ''} onChange={setChoice} clearable={false}
      options={[
        { value: '', label: t('namedPrint.standard') },
        ...rows.map(row => ({ value: row.id, label: row.name, description: labels.styles[row.style] })),
      ]}
    />
  );

  return {
    selector, selected, setChoice,
    filename: (name: string) => selected ? name.replace(/\.pdf$/i, '') + ' - ' + selected.name : name,
  };
}
