import { useTranslation } from 'react-i18next';
import { MultiSelect } from '../../components/ui/multi-select';

interface FieldProps {
  records?: { customFields?: string[] }[];
  choicesByField?: string[][];
  value?: string[][];
  onChange: (values?: string[][]) => void;
}

export function ReportMasterFields({ records = [], choicesByField, value, onChange }: FieldProps) {
  const { t } = useTranslation(['reports', 'common', 'masters']);
  const selected = value ?? [[], [], [], []];
  const options = selected.map((current, index) => {
    const choices = new Set([...current, ...(choicesByField?.[index] ?? [])]);

    for (const record of records) {
      const text = record.customFields?.[index];

      if (text) {
        choices.add(text);
      }
    }

    return [...choices].sort().map(text => ({ value: text, label: text }));
  });

  if (!options.some(list => list.length)) {
    return null;
  }

  function update(index: number, values: string[]) {
    const next = selected.map((current, i) => i === index ? values : current);

    onChange(next.some(field => field.length) ? next : undefined);
  }

  return (
    <details className="col-span-full text-xs text-zinc-700 dark:text-zinc-200">
      <summary className="cursor-pointer font-medium">
        {t('masters:form.reportFields')} {value && `(${selected.flat().length})`}
      </summary>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {selected.map((current, index) => (
          <div key={index} className="min-w-0 space-y-1.5">
            <span>{t('masters:form.field', { index: index + 1 })}</span>
            <MultiSelect
              ariaLabel={t('masters:form.field', { index: index + 1 })} options={options[index] ?? []} value={current}
              allLabel={t('runner.allValues')} clearLabel={t('common:actions.clear')}
              countLabel={count => t('runner.valuesSelected', { count })} onChange={values => update(index, values)}
            />
          </div>
        ))}
      </div>
    </details>
  );
}
