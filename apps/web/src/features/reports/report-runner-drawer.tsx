import { useState } from 'react';
import { Download, FileText, Play } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { BranchFilterSelect } from '../../app/branch-filter-select';
import { useLocale } from '../../app/locale-context';
import { useUrlParam } from '../../app/url-state';
import { useMastersOverview } from '../masters/masters.queries';
import { downloadReportExport, runReportEngineApi } from './reports.api';
import { reportSupportsBranch } from './report-branch-support';
import { useReportLabels } from './report-labels';
import { ReportResultView } from './report-result-view';
import type { ReportEngineItem, ReportRunResult } from './reports.types';
import { apiErrorMessage } from '../../app/api-error-message';

export interface ReportRunnerDrawerProps {
  engine: ReportEngineItem;
  initialPreset: string;
}

const DATASET_CHOICES = ['sales', 'purchases', 'bank', 'nominal'] as const;

export function ReportRunnerDrawer({ engine, initialPreset }: ReportRunnerDrawerProps) {
  const { t } = useTranslation(['reports', 'common']);
  const labels = useReportLabels();
  const { locale } = useLocale();
  const mastersQuery = useMastersOverview();
  const [presetName, setPresetName] = useState(initialPreset);
  const [basis, setBasis] = useState<'accrual' | 'cash'>('accrual');
  const [dataset, setDataset] = useState<'sales' | 'purchases' | 'bank' | 'nominal'>('sales');
  const [businessUnitId, setBusinessUnitId] = useState('');
  const [branchId, setBranchId] = useUrlParam('branch', '');
  const [partyId, setPartyId] = useState('');
  const [year, setYear] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ReportRunResult | null>(null);

  const units = mastersQuery.data?.businessUnits ?? [];
  const scope = engine.partyScope;
  const supportsBranch = reportSupportsBranch(engine.id, presetName);
  const showCustomers = scope === 'customer' || scope === 'both';
  const showSuppliers = scope === 'supplier' || scope === 'both';
  const parties = [
    ...(showCustomers ? (mastersQuery.data?.customers ?? []) : []).map((c) => ({ value: c.id, label: t('runner.partyCustomer', { name: c.businessName }) })),
    ...(showSuppliers ? (mastersQuery.data?.suppliers ?? []) : []).map((s) => ({ value: s.id, label: t('runner.partySupplier', { name: s.businessName }) })),
  ];

  function buildPayload() {
    return {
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
    };
  }

  async function handleRun() {
    setLoading(true);

    try {
      const res = await runReportEngineApi(buildPayload());

      setResult(res.report);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleExport(format: 'xlsx' | 'csv' | 'pdf') {
    try {
      await downloadReportExport({ ...buildPayload(), format, locale });
      toast.success(t('runner.downloaded', { file: `${engine.id}.${format}` }));
    } catch (err) {
      toast.error(apiErrorMessage(err));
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
        {scope && engine.id !== 'analytical_crosstab' && (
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
        <Button size="sm" variant="primary" disabled={loading || !engine.entitled} onClick={() => void handleRun()}>
          <Play className="size-3.5" /> {loading ? t('runner.generating') : t('runner.run')}
        </Button>
        <Button size="sm" variant="outline" disabled={!engine.entitled} onClick={() => void handleExport('pdf')}>
          <FileText className="size-3.5" /> {t('runner.exportPdf')}
        </Button>
        <Button size="sm" variant="outline" disabled={!engine.entitled} onClick={() => void handleExport('xlsx')}>
          <Download className="size-3.5" /> {t('runner.exportExcel')}
        </Button>
        <Button size="sm" variant="outline" disabled={!engine.entitled} onClick={() => void handleExport('csv')}>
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
