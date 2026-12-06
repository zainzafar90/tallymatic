import { useState } from 'react';
import { Download, Play, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { downloadReportExport, runReportEngineApi } from './reports.api';
import type { ReportEngineItem, ReportRunResult } from './reports.types';

export interface ReportRunnerDrawerProps {
  engine: ReportEngineItem;
  initialPreset: string;
}

export function ReportRunnerDrawer({ engine, initialPreset }: ReportRunnerDrawerProps) {
  const [presetName, setPresetName] = useState(initialPreset);
  const [basis, setBasis] = useState<'accrual' | 'cash'>('accrual');
  const [dataset, setDataset] = useState<'sales' | 'purchases'>('sales');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ReportRunResult | null>(null);

  async function handleRun() {
    setLoading(true);

    try {
      const res = await runReportEngineApi({
        engineId: engine.id,
        presetName,
        basis,
        dataset,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      });

      setResult(res.report);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function handleExport(format: 'xlsx' | 'csv') {
    try {
      await downloadReportExport({
        engineId: engine.id,
        presetName,
        basis,
        dataset,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        format,
      });
      toast.success(`Downloaded ${engine.id}.${format}`);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {engine.samplePresets.map((p) => (
          <Button
            key={p}
            size="xs"
            variant={presetName === p ? 'dark' : 'outline'}
            onClick={() => setPresetName(p)}
          >
            {p}
          </Button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">From Date</label>
          <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="mt-1" />
        </div>
        <div>
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">To Date</label>
          <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="mt-1" />
        </div>
        {engine.supportsCashBasis && (
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Basis</label>
            <div className="mt-1 flex gap-1.5">
              <Button size="xs" variant={basis === 'accrual' ? 'dark' : 'outline'} onClick={() => setBasis('accrual')}>
                Accrual
              </Button>
              <Button size="xs" variant={basis === 'cash' ? 'dark' : 'outline'} onClick={() => setBasis('cash')}>
                Cash
              </Button>
            </div>
          </div>
        )}
        {engine.id === 'analytical_crosstab' && (
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">Dataset</label>
            <div className="mt-1 flex gap-1.5">
              <Button size="xs" variant={dataset === 'sales' ? 'dark' : 'outline'} onClick={() => setDataset('sales')}>
                Sales
              </Button>
              <Button size="xs" variant={dataset === 'purchases' ? 'dark' : 'outline'} onClick={() => setDataset('purchases')}>
                Purchases
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" disabled={loading || !engine.entitled} onClick={() => void handleRun()}>
          <Play className="size-3.5" /> {loading ? 'Running SQL...' : 'Run Report'}
        </Button>
        <Button size="sm" variant="outline" disabled={!engine.entitled} onClick={() => void handleExport('xlsx')}>
          <Download className="size-3.5" /> Export XLSX
        </Button>
        <Button size="sm" variant="outline" disabled={!engine.entitled} onClick={() => void handleExport('csv')}>
          <Download className="size-3.5" /> Export CSV
        </Button>
        <Button size="sm" variant="outline" onClick={() => window.print()}>
          <Printer className="size-3.5" /> Print / PDF
        </Button>
      </div>

      {!engine.entitled && (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
          This engine requires <strong>{engine.planRequired.replace('_', ' ')}</strong>. Upgrade plan or enable add-on in Platform &amp; SaaS.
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
                <Badge key={k} color="zinc" className="font-mono-num">
                  {k}: {String(v)}
                </Badge>
              ))}
            </div>
          </div>

          {result.rows.length === 0 ? (
            <div className="rounded-lg border border-zinc-950/10 bg-zinc-50 p-4 text-xs text-zinc-600 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-300">
              <p className="font-semibold">
                {result.emptyReason === 'missing_prerequisite' ? 'Prerequisite Setup Required' : 'No Records in Selected Period'}
              </p>
              {result.nextStepHint && <p className="mt-1">{result.nextStepHint}</p>}
            </div>
          ) : (
            <div className="max-h-80 overflow-auto rounded-lg border border-zinc-950/10 dark:border-white/10">
              <table className="w-full text-start text-xs">
                <thead className="sticky top-0 bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                  <tr>
                    {result.columns.map((c) => (
                      <th key={c.key} className="whitespace-nowrap px-3 py-2 text-start font-semibold">
                        {c.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                  {result.rows.slice(0, 100).map((row, idx) => (
                    <tr key={idx} className="hover:bg-zinc-50 dark:hover:bg-white/[3%]">
                      {result.columns.map((c) => (
                        <td
                          key={c.key}
                          className={`whitespace-nowrap px-3 py-1.5 ${c.type === 'number' ? 'font-mono-num text-end' : ''}`}
                        >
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
