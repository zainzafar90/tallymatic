import { useState } from 'react';
import { Download, FileText, Play } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { useMastersOverview } from '../masters/masters.queries';
import { downloadReportExport, runReportEngineApi } from './reports.api';
import type { ReportEngineItem, ReportRunResult } from './reports.types';

export interface ReportRunnerDrawerProps {
  engine: ReportEngineItem;
  initialPreset: string;
}

const DATASET_CHOICES: Array<{ id: 'sales' | 'purchases' | 'bank' | 'nominal'; label: string }> = [
  { id: 'sales', label: 'Sales' },
  { id: 'purchases', label: 'Purchases' },
  { id: 'bank', label: 'Bank' },
  { id: 'nominal', label: 'Accounts' },
];

export function ReportRunnerDrawer({ engine, initialPreset }: ReportRunnerDrawerProps) {
  const mastersQuery = useMastersOverview();
  const [presetName, setPresetName] = useState(initialPreset);
  const [basis, setBasis] = useState<'accrual' | 'cash'>('accrual');
  const [dataset, setDataset] = useState<'sales' | 'purchases' | 'bank' | 'nominal'>('sales');
  const [businessUnitId, setBusinessUnitId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [year, setYear] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ReportRunResult | null>(null);

  const units = mastersQuery.data?.businessUnits ?? [];
  const parties = [
    ...(mastersQuery.data?.customers ?? []).map((c) => ({ value: c.id, label: `Customer · ${c.businessName}` })),
    ...(mastersQuery.data?.suppliers ?? []).map((s) => ({ value: s.id, label: `Supplier · ${s.businessName}` })),
  ];

  function buildPayload() {
    return {
      engineId: engine.id,
      presetName,
      basis,
      dataset,
      businessUnitId: businessUnitId || undefined,
      partyId: partyId || undefined,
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
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleExport(format: 'xlsx' | 'csv' | 'pdf') {
    try {
      await downloadReportExport({ ...buildPayload(), format });
      toast.success(`Downloaded ${engine.id}.${format}`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {engine.samplePresets.map((p) => (
          <Button key={p} size="xs" variant={presetName === p ? 'dark' : 'outline'} onClick={() => setPresetName(p)}>
            {p}
          </Button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input type="date" label="From Date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        <Input type="date" label="To Date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        <Select
          label="Business Division"
          value={businessUnitId}
          onChange={setBusinessUnitId}
          options={[{ value: '', label: 'All Divisions' }, ...units.map((u) => ({ value: u.id, label: u.name }))]}
        />
        {engine.id === 'analytical_crosstab' ? (
          <Input type="number" label="Year (Optional)" value={year} onChange={(e) => setYear(e.target.value)} placeholder="e.g. 2026" isMono />
        ) : (
          <Select
            searchable
            label="Customer / Supplier"
            placeholder="Search customer or supplier..."
            value={partyId}
            onChange={setPartyId}
            options={[{ value: '', label: 'All Parties' }, ...parties]}
          />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {engine.supportsCashBasis && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-zinc-500">Basis:</span>
            <Button size="xs" variant={basis === 'accrual' ? 'dark' : 'outline'} onClick={() => setBasis('accrual')}>Accrual</Button>
            <Button size="xs" variant={basis === 'cash' ? 'dark' : 'outline'} onClick={() => setBasis('cash')}>Cash</Button>
          </div>
        )}
        {engine.id === 'analytical_crosstab' && (
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-zinc-500">Data:</span>
            {DATASET_CHOICES.map((ds) => (
              <Button key={ds.id} size="xs" variant={dataset === ds.id ? 'dark' : 'outline'} onClick={() => setDataset(ds.id)}>
                {ds.label}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={loading || !engine.entitled} onClick={() => void handleRun()}>
          <Play className="size-3.5" /> {loading ? 'Generating Report...' : 'Run Report'}
        </Button>
        <Button size="sm" variant="outline" disabled={!engine.entitled} onClick={() => void handleExport('pdf')}>
          <FileText className="size-3.5" /> Export PDF
        </Button>
        <Button size="sm" variant="outline" disabled={!engine.entitled} onClick={() => void handleExport('xlsx')}>
          <Download className="size-3.5" /> Export Excel
        </Button>
        <Button size="sm" variant="outline" disabled={!engine.entitled} onClick={() => void handleExport('csv')}>
          <Download className="size-3.5" /> Export CSV
        </Button>
      </div>

      {!engine.entitled && (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
          This report requires the <strong>{engine.planRequired.replace(/_/g, ' ')}</strong> plan. Enable it in Settings &rarr; Import Data &amp; Plan.
        </div>
      )}

      {result && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-zinc-950 dark:text-white">{result.title}</p>
              <p className="text-xs text-zinc-500">{result.presetName} · {result.rows.length} row(s)</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(result.totals).map(([k, v]) => (
                <Badge key={k} color="zinc" className="font-mono-num">{k}: {String(v)}</Badge>
              ))}
            </div>
          </div>

          {result.rows.length === 0 ? (
            <div className="rounded-lg border border-zinc-950/10 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-300">
              <p className="font-semibold">
                {result.emptyReason === 'missing_prerequisite' ? 'Setup Needed Before Running' : 'No Records in Selected Period'}
              </p>
              {result.nextStepHint && <p className="mt-1">{result.nextStepHint}</p>}
            </div>
          ) : (
            <div className="max-h-80 overflow-auto rounded-lg border border-zinc-950/10 dark:border-white/10">
              <table className="w-full text-start text-xs">
                <thead className="sticky top-0 bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                  <tr>
                    {result.columns.map((c) => (
                      <th key={c.key} className="whitespace-nowrap px-3 py-2 text-start font-semibold">{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                  {result.rows.slice(0, 100).map((row, idx) => (
                    <tr key={idx} className="hover:bg-zinc-50 dark:hover:bg-white/[3%]">
                      {result.columns.map((c) => (
                        <td key={c.key} className={`whitespace-nowrap px-3 py-1.5 ${c.type === 'number' ? 'font-mono-num text-end' : ''}`}>
                          {row[c.key] ?? '-'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
