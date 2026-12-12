import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { reportFilters, validListRanges, type ReportSort } from '@tezaccount/shared';
import { Download, FileText, Play } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { ReportFilters } from './report-filters';
import { Select } from '../../components/ui/select';
import { BranchFilterSelect } from '../../app/branch-filter-select';
import { useLocale } from '../../app/locale-context';
import { useUrlParam } from '../../app/url-state';
import { downloadReportExport, runReportEngineApi, type RunReportPayload } from './reports.api';
import { reportSupportsBranch } from './report-branch-support';
import { useReportLabels } from './report-labels';
import { ReportResultView } from './report-result-view';
import type { ReportEngineItem } from './reports.types';
import { apiErrorMessage } from '../../app/api-error-message';

export interface ReportRunnerDrawerProps {
  engine: ReportEngineItem;
  initialPreset: string;
}

const DATASET_CHOICES = ['sales', 'purchases', 'bank', 'nominal'] as const;

export function ReportRunnerDrawer({ engine, initialPreset }: ReportRunnerDrawerProps) {
  const { t } = useTranslation(['reports', 'common', 'sales']);
  const labels = useReportLabels();
  const { locale } = useLocale();
  const [presetName, setPresetName] = useState(initialPreset);
  const [basis, setBasis] = useState<'accrual' | 'cash'>('accrual');
  const [dataset, setDataset] = useState<'sales' | 'purchases' | 'bank' | 'nominal'>('sales');
  const [values, setValues] = useState<Partial<RunReportPayload>>({});
  const [sort, setSort] = useState<ReportSort>();
  const [branchId, setBranchId] = useUrlParam('branch', '');
  const [year, setYear] = useState('');
  const queryClient = useQueryClient();
  const mutationKey = ['report-action', useId()];
  const run = useMutation({ mutationKey, mutationFn: runReportEngineApi, onError: (err) => toast.error(apiErrorMessage(err)) });
  const download = useMutation({
    mutationKey,
    mutationFn: downloadReportExport,
    onSuccess: (_, sent) => toast.success(t('runner.downloaded', { file: `${sent.engineId}.${sent.format}` })),
    onError: (err) => toast.error(apiErrorMessage(err)),
  });

  const fields = reportFilters(engine.id, presetName);
  const supportsBranch = reportSupportsBranch(engine.id, presetName);
  const payload: RunReportPayload = {
    engineId: engine.id, presetName, basis, dataset, ...values,
    year: year ? Number(year) : undefined,
    branchId: supportsBranch && branchId ? branchId : undefined,
  };
  const invalidRange = !validListRanges(payload);
  const invalidDate = Boolean(payload.fromDate && payload.toDate && payload.fromDate > payload.toDate);
  const disabled = invalidRange || invalidDate || run.isPending || download.isPending || !engine.entitled;
  const result = JSON.stringify(payload) === JSON.stringify(run.variables) ? run.data?.report : undefined;

  function update(patch: Partial<RunReportPayload>) {
    setValues(current => Object.fromEntries(Object.entries({ ...current, ...patch }).filter(([, v]) =>
      Array.isArray(v) ? v.length : Boolean(v)
    )));
  }

  function choosePreset(next: string) {
    const target = reportFilters(engine.id, next);

    setSort(undefined);
    setPresetName(next);
    update({
      status: undefined,
      partyId: target.party === fields.party && !target.bills ? values.partyId : undefined,
      supplierIds: target.bills ? values.supplierIds : undefined,
      docType: target.sales || target.bills ? values.docType : undefined,
      productId: target.product ? values.productId : undefined,
      categoryId: target.inventory ? values.categoryId : undefined,
      warehouseId: target.warehouse ? values.warehouseId : undefined,
      serialNumber: target.serial ? values.serialNumber : undefined,
      toDate: target.dates ? values.toDate : undefined,
      businessUnitId: target.businessUnit ? values.businessUnitId : undefined,
      fromDate: target.asOf || !target.dates ? undefined : values.fromDate,
      numberFrom: target.numbers ? values.numberFrom : undefined,
      numberTo: target.numbers ? values.numberTo : undefined,
    });
  }

  function submit(action: 'run' | 'xlsx' | 'csv' | 'pdf') {
    if (queryClient.isMutating({ mutationKey })) {
      return;
    }

    if (action === 'run') {
      run.mutate(payload);
    } else {
      download.mutate({ ...payload, sort, format: action, locale });
    }
  }

  return (
    <div className="space-y-4">
      {engine.samplePresets.length > 6 ? (
        <Select
          label={t('runner.preset')} value={presetName} onChange={choosePreset} searchable
          options={engine.samplePresets.map(p => ({ value: p, label: labels.presetLabel(engine.id, p) }))}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {engine.samplePresets.map(p => (
            <Button key={p} size="xs" variant={presetName === p ? 'dark' : 'outline'} onClick={() => choosePreset(p)}>
              {labels.presetLabel(engine.id, p)}
            </Button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ReportFilters fields={fields} values={values} invalidRange={invalidRange} onChange={update} />
        {supportsBranch && <BranchFilterSelect labeled value={branchId} onChange={setBranchId} />}
        {engine.id === 'analytical_crosstab' && (
          <Input type="number" label={t('runner.yearOptional')} value={year} onChange={(e) => setYear(e.target.value)} placeholder={t('runner.yearPlaceholder')} isMono />
        )}
      </div>
      {invalidRange && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{fields.sales ? t('runner.invalidRange') : t('runner.invalidNumbers')}</p>}
      {invalidDate && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('runner.invalidDate')}</p>}

      <div className="flex flex-wrap items-center gap-3">
        {engine.supportsCashBasis && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-zinc-500">{t('runner.basis')}</span>
            <Button size="xs" variant={basis === 'accrual' ? 'dark' : 'outline'} onClick={() => setBasis('accrual')}>{t('runner.accrual')}</Button>
            <Button size="xs" variant={basis === 'cash' ? 'dark' : 'outline'} onClick={() => setBasis('cash')}>{t('runner.cash')}</Button>
          </div>
        )}
        {engine.id === 'analytical_crosstab' && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-zinc-500">{t('runner.data')}</span>
            {DATASET_CHOICES.map((ds) => (
              <Button key={ds} size="xs" variant={dataset === ds ? 'dark' : 'outline'} onClick={() => setDataset(ds)}>
                {t(`runner.datasets.${ds}`)}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={disabled} onClick={() => submit('run')}>
          <Play className="size-3.5" /> {run.isPending ? t('runner.generating') : t('runner.run')}
        </Button>
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => submit('pdf')}>
          <FileText className="size-3.5" /> {t('runner.exportPdf')}
        </Button>
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => submit('xlsx')}>
          <Download className="size-3.5" /> {t('runner.exportExcel')}
        </Button>
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => submit('csv')}>
          <Download className="size-3.5" /> {t('runner.exportCsv')}
        </Button>
      </div>

      {!engine.entitled && (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
          <Trans t={t} i18nKey="runner.planRequired" values={{ plan: labels.planLabel(engine.planRequired) }} components={{ strong: <strong /> }} />
        </div>
      )}

      {result && <ReportResultView result={result} sort={sort} onSort={setSort} />}
    </div>
  );
}
