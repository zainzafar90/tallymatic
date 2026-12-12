import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { validListRanges } from '@tezaccount/shared';
import { Download, FileText, Play } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { MultiSelect } from '../../components/ui/multi-select';
import { Select } from '../../components/ui/select';
import { BranchFilterSelect } from '../../app/branch-filter-select';
import { useLocale } from '../../app/locale-context';
import { useUrlParam } from '../../app/url-state';
import { useMastersOverview } from '../masters/masters.queries';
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
  const mastersQuery = useMastersOverview();
  const [presetName, setPresetName] = useState(initialPreset);
  const [basis, setBasis] = useState<'accrual' | 'cash'>('accrual');
  const [dataset, setDataset] = useState<'sales' | 'purchases' | 'bank' | 'nominal'>('sales');
  const [businessUnitId, setBusinessUnitId] = useState('');
  const [branchId, setBranchId] = useUrlParam('branch', '');
  const [partyId, setPartyId] = useState('');
  const [customerIds, setCustomerIds] = useState<string[]>([]);
  const [docType, setDocType] = useState<RunReportPayload['docType']>();
  const [numberFrom, setNumberFrom] = useState('');
  const [numberTo, setNumberTo] = useState('');
  const [year, setYear] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const queryClient = useQueryClient();
  const mutationKey = ['report-action', useId()];
  const run = useMutation({ mutationKey, mutationFn: runReportEngineApi, onError: (err) => toast.error(apiErrorMessage(err)) });
  const download = useMutation({
    mutationKey,
    mutationFn: downloadReportExport,
    onSuccess: (_, sent) => toast.success(t('runner.downloaded', { file: `${sent.engineId}.${sent.format}` })),
    onError: (err) => toast.error(apiErrorMessage(err)),
  });

  const units = mastersQuery.data?.businessUnits ?? [];
  const salesRegister = engine.id === 'sales_register';
  const scope = engine.partyScope;
  const supportsBranch = reportSupportsBranch(engine.id, presetName);
  const showCustomers = !salesRegister && (scope === 'customer' || scope === 'both');
  const showSuppliers = scope === 'supplier' || scope === 'both';
  const parties = [
    ...(showCustomers ? (mastersQuery.data?.customers ?? []) : []).map((c) => ({ value: c.id, label: t('runner.partyCustomer', { name: c.businessName }) })),
    ...(showSuppliers ? (mastersQuery.data?.suppliers ?? []) : []).map((s) => ({ value: s.id, label: t('runner.partySupplier', { name: s.businessName }) })),
  ];

  const payload: RunReportPayload = {
    engineId: engine.id,
    presetName,
    basis,
    dataset,
    businessUnitId: businessUnitId || undefined,
    branchId: supportsBranch && branchId ? branchId : undefined,
    partyId: scope && partyId ? partyId : undefined,
    year: year ? Number(year) : undefined,
    fromDate: fromDate || undefined,
    toDate: toDate || undefined,
    ...(salesRegister && {
      customerIds: customerIds.length ? customerIds : undefined,
      docType,
      numberFrom: numberFrom.trim() || undefined,
      numberTo: numberTo.trim() || undefined,
    }),
  };
  const invalidRange = salesRegister && !validListRanges(payload);
  const disabled = invalidRange || run.isPending || download.isPending || !engine.entitled;
  const result = JSON.stringify(payload) === JSON.stringify(run.variables) ? run.data?.report : undefined;

  function submit(action: 'run' | 'xlsx' | 'csv' | 'pdf') {
    if (queryClient.isMutating({ mutationKey })) {
      return;
    }

    if (action === 'run') {
      run.mutate(payload);
    } else {
      download.mutate({ ...payload, format: action, locale });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {engine.samplePresets.map((p) => (
          <Button key={p} size="xs" variant={presetName === p ? 'dark' : 'outline'} onClick={() => setPresetName(p)}>
            {labels.presetLabel(engine.id, p)}
          </Button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input type="date" label={t('common:fields.from')} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        <Input type="date" label={t('common:fields.to')} value={toDate} onChange={(e) => setToDate(e.target.value)} />
        <Select
          label={t('runner.businessDivision')}
          value={businessUnitId}
          onChange={setBusinessUnitId}
          options={[{ value: '', label: t('runner.allDivisions') }, ...units.map((u) => ({ value: u.id, label: u.name }))]}
        />
        {supportsBranch && <BranchFilterSelect labeled value={branchId} onChange={setBranchId} />}
        {engine.id === 'analytical_crosstab' && (
          <Input type="number" label={t('runner.yearOptional')} value={year} onChange={(e) => setYear(e.target.value)} placeholder={t('runner.yearPlaceholder')} isMono />
        )}
        {salesRegister && (
          <>
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-white">{t('sales:customers.title')}</span>
              <MultiSelect
                ariaLabel={t('sales:customers.title')}
                value={customerIds}
                onChange={setCustomerIds}
                options={(mastersQuery.data?.customers ?? []).map(c => ({ value: c.id, label: `${c.businessName} · ${c.accountNumber}` }))}
                allLabel={t('sales:invoices.filters.allCustomers')}
                searchPlaceholder={t('sales:invoices.filters.customerSearch')}
                countLabel={count => t('sales:invoices.filters.customersCount', { count })}
                clearLabel={t('common:actions.clear')}
              />
            </div>
            <Select
              label={t('runner.transactionType')}
              value={docType ?? 'all'}
              onChange={value => setDocType(value === 'SI' || value === 'SC' ? value : undefined)}
              options={[
                { value: 'all', label: t('sales:invoices.filters.all') },
                { value: 'SI', label: t('sales:invoices.filters.invoices') },
                { value: 'SC', label: t('sales:invoices.filters.creditNotes') },
              ]}
            />
            <Input label={t('runner.invoiceFrom')} isMono maxLength={80} value={numberFrom} onChange={e => setNumberFrom(e.target.value)} />
            <Input label={t('runner.invoiceTo')} isMono maxLength={80} value={numberTo} onChange={e => setNumberTo(e.target.value)} aria-invalid={invalidRange} />
          </>
        )}
        {scope && !salesRegister && engine.id !== 'analytical_crosstab' && (
          <Select
            searchable
            label={t('runner.party')}
            placeholder={t('runner.searchParty')}
            value={partyId}
            onChange={setPartyId}
            options={[{ value: '', label: t('runner.allParties') }, ...parties]}
          />
        )}
      </div>
      {invalidRange && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('runner.invalidRange')}</p>}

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

      {result && <ReportResultView result={result} />}
    </div>
  );
}
