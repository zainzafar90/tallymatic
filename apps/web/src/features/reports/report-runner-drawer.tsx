import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { reportFilters, validListRanges, type ReportSort } from '@tezaccount/shared';
import { Download, FileText, Play } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { AnalyticalFilters } from './analytical-filters';
import { ReportBudgetFilter } from './report-budget-filter';
import { ReportPartyOptions } from './report-party-options';
import { ReportFilters } from './report-filters';
import { Select } from '../../components/ui/select';
import { BranchFilterSelect } from '../../app/branch-filter-select';
import { useLocale } from '../../app/locale-context';
import { useUrlParam } from '../../app/url-state';
import { downloadReportExport, runReportEngineApi, type RunReportPayload } from './reports.api';
import { reportSupportsBranch } from './report-branch-support';
import { useReportLabels } from './report-labels';
import { useReportPaper } from './report-print-controls';
import { ReportResultView } from './report-result-view';
import type { ReportEngineItem } from './reports.types';
import { apiErrorMessage } from '../../app/api-error-message';

export interface ReportRunnerDrawerProps {
  engine: ReportEngineItem;
  initialPreset: string;
}

export function ReportRunnerDrawer({ engine, initialPreset }: ReportRunnerDrawerProps) {
  const { t } = useTranslation(['reports', 'common', 'sales', 'masters']);
  const labels = useReportLabels();
  const { locale } = useLocale();
  const [presetName, setPresetName] = useState(initialPreset);
  const [basis, setBasis] = useState<'accrual' | 'cash'>('accrual');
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
  const { control, paper } = useReportPaper(fields.variant);
  const supportsBranch = reportSupportsBranch(engine.id, presetName);
  const payload: RunReportPayload = {
    engineId: engine.id, presetName, basis, ...values,
    ...values.docTypes?.length === 1 ? { docType: values.docTypes[0], docTypes: undefined } : {},
    year: year && !values.fromDate && !values.toDate ? Number(year) : undefined,
    branchId: supportsBranch && branchId ? branchId : undefined,
  };
  const invalidRange = !validListRanges(payload);
  const invalidDate = Boolean(payload.fromDate && payload.toDate && payload.fromDate > payload.toDate);
  const invalidComparison = Boolean((values.compareFromDate || values.compareToDate)
    && (!values.compareFromDate || !values.compareToDate || values.compareFromDate > values.compareToDate));
  const disabled = invalidComparison || invalidRange || invalidDate || run.isPending || download.isPending || !engine.entitled;
  const result = JSON.stringify(payload) === JSON.stringify(run.variables) ? run.data?.report : undefined;

  function update(patch: Partial<RunReportPayload>) {
    if ((fields.datedBalance && 'fromDate' in patch) || 'includePdc' in patch || 'accountRole' in patch
      || 'bankGroup' in patch || 'bankDisplay' in patch || 'includePending' in patch || 'includeOpening' in patch
      || 'groupBy' in patch || 'measureOne' in patch || 'measureTwo' in patch || 'year' in patch) {
      setSort(undefined);
    }

    if ('projectId' in patch && patch.projectId !== values.projectId && engine.id === 'budget_variance') {
      patch = { ...patch, budgetId: undefined, budgetIds: undefined };
    }

    if ('fromDate' in patch && !patch.fromDate) {
      patch = { ...patch, includeOpening: undefined };
    }

    setValues(current => Object.fromEntries(Object.entries({ ...current, ...patch }).filter(([, v]) =>
      Array.isArray(v) ? v.length : Boolean(v)
    )));
  }

  function choosePreset(next: string) {
    const target = reportFilters(engine.id, next);
    const keepNumbers = target.numbers && target.bills === fields.bills && target.sales === fields.sales
      && target.variant.split('_')[0] === fields.variant.split('_')[0];

    setPresetName(next);
    update({
      memberName: undefined, salePriceMode: undefined,
      status: undefined, auditType: undefined, auditEntityType: undefined, auditUserId: undefined,
      budgetId: target.project === fields.project ? values.budgetId : undefined, budgetIds: undefined,
      rateCode: target.rateCode ? values.rateCode : undefined,
      regionCode: target.regionCode ? values.regionCode : undefined,
      salespersonId: target.workforce ? values.salespersonId : undefined, groupField: undefined,
      groupBy: undefined, compareFromDate: undefined, compareToDate: undefined,
      masterFields: target.fieldSource === fields.fieldSource ? values.masterFields : undefined,
      partyId: target.party === fields.party && !target.bills && !target.sales ? values.partyId : undefined,
      accountRole: target.combined ? values.accountRole : undefined,
      includePdc: target.includePdc && fields.party === target.party ? values.includePdc : undefined,
      activityRows: target.partyActivity ? values.activityRows : undefined,
      customerIds: target.sales || target.combined ? values.customerIds : undefined,
      measureOne: undefined, measureTwo: undefined, sectionIds: undefined, nominalIds: undefined,
      projectId: target.project ? values.projectId : undefined,
      movementType: target.assemblyMovement ? values.movementType : undefined,
      includeOpening: target.includeOpening ? values.includeOpening : undefined,
      excludeZero: target.excludeZero ? values.excludeZero : undefined,
      bankAccountIds: target.bank ? values.bankAccountIds : undefined,
      bankGroup: undefined, bankDisplay: undefined, includePending: undefined,
      supplierIds: target.bills || target.combined ? values.supplierIds : undefined,
      docType: target.saleType ? values.docType : undefined,
      docTypes: target.docType && target.bills === fields.bills ? values.docTypes : undefined,
      productIds: target.product ? values.productIds : undefined,
      categoryIds: target.inventory ? values.categoryIds : undefined,
      warehouseId: target.warehouse ? values.warehouseId : undefined,
      serialNumber: target.serial ? values.serialNumber : undefined,
      toDate: target.dates ? values.toDate : undefined,
      businessUnitId: target.businessUnit ? values.businessUnitId : undefined,
      fromDate: (target.asOf && !target.datedBalance) || !target.dates ? undefined : values.fromDate,
      numberFrom: keepNumbers ? values.numberFrom : undefined,
      numberTo: keepNumbers ? values.numberTo : undefined,
    });
  }

  function submit(action: 'run' | 'xlsx' | 'csv' | 'pdf') {
    if (queryClient.isMutating({ mutationKey })) {
      return;
    }

    if (action === 'run') {
      run.mutate(payload);
    } else {
      download.mutate({ ...payload, sort, format: action, locale, paper: action === 'pdf' ? paper : undefined });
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
        {engine.id === 'budget_variance' && (
          <ReportBudgetFilter variant={fields.variant} values={values} onChange={update} />
        )}
        <ReportFilters fields={fields} values={values} invalidRange={invalidRange} onChange={update} />
        {(fields.includePdc || fields.excludeZero) && <ReportPartyOptions fields={fields} values={values} onChange={update} />}
        {fields.comparative && (
          <>
            <p className="col-span-full text-xs text-zinc-600 dark:text-zinc-300">{t('runner.comparisonHint')}</p>
            <Input type="date" label={t('runner.compareFrom')} value={values.compareFromDate ?? ''} onChange={e => update({ compareFromDate: e.target.value })} />
            <Input type="date" label={t('runner.compareTo')} value={values.compareToDate ?? ''} onChange={e => update({ compareToDate: e.target.value })} />
          </>
        )}
        {fields.fieldSummary && (
          <Select label={t('runner.groupField')} value={String(values.groupField ?? 1)} onChange={value => update({ groupField: Number(value) })}
            options={[1, 2, 3, 4].map(index => ({ value: String(index), label: t('masters:form.field', { index }) }))}
          />
        )}
        {supportsBranch && <BranchFilterSelect labeled value={branchId} onChange={setBranchId} />}
        {control}
        {fields.pivot && <AnalyticalFilters pivot={fields.pivot} values={values} onChange={update} />}
        {fields.pivot && !values.fromDate && !values.toDate && (
          <Input type="number" label={t('runner.yearOptional')} value={year} onChange={(e) => setYear(e.target.value)} placeholder={t('runner.yearPlaceholder')} isMono />
        )}
      </div>
      {invalidRange && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{fields.sales ? t('runner.invalidRange') : t('runner.invalidNumbers')}</p>}
      {invalidComparison && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('runner.invalidComparison')}</p>}
      {invalidDate && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('runner.invalidDate')}</p>}

      <div className="flex flex-wrap items-center gap-3">
        {engine.supportsCashBasis && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-zinc-500">{t('runner.basis')}</span>
            <Button size="xs" variant={basis === 'accrual' ? 'dark' : 'outline'} onClick={() => setBasis('accrual')}>{t('runner.accrual')}</Button>
            <Button size="xs" variant={basis === 'cash' ? 'dark' : 'outline'} onClick={() => setBasis('cash')}>{t('runner.cash')}</Button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 max-sm:[&>button]:min-h-12 sm:flex sm:flex-wrap sm:items-center">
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
