import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Search, Star } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale } from '../../app/locale-context';
import { useUrlParam } from '../../app/url-state';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useSmartSettings, useToggleFavouriteReportMutation } from '../settings/smart-settings.queries';
import { ReportEngineRow } from './report-engine-row';
import { ReportRunnerDrawer } from './report-runner-drawer';
import { ReportsFavouritesGrid } from './reports-favourites-grid';
import { useReportsCatalog } from './reports.queries';
import type { ReportEngineItem } from './reports.types';

export interface ReportsPageProps {
  initialReportId?: string;
}

const REPORT_LINK_MAP: Record<string, { engineId: string; preset: string }> = {
  ar_aging: { engineId: 'receivables_aging', preset: 'Aged Debtors Summary' },
  ap_aging: { engineId: 'purchase_payables', preset: 'Aged Creditors Summary' },
  profit_and_loss: { engineId: 'financial_statements', preset: 'Profit & Loss Account' },
};

const PLAN_LABELS: Record<string, string> = {
  starter: 'Starter Ledger',
  prime: 'Prime Business',
  advanced_plus: 'Advanced Plus',
  executive: 'Executive ERP',
  enterprise_all_unlocked: 'Enterprise All-Unlocked',
};

export function ReportsPage({ initialReportId }: ReportsPageProps) {
  const { t } = useLocale();
  const reportsQuery = useReportsCatalog();
  const smartQuery = useSmartSettings();
  const toggleStarMut = useToggleFavouriteReportMutation();

  const [activeTab, setActiveTab] = useUrlParam('rtab', 'favourites');
  const [searchQuery, setSearchQuery] = useUrlParam('rq', '');
  const [selectedCategory, setSelectedCategory] = useUrlParam('cat', 'all');
  const [activeRunner, setActiveRunner] = useState<{ engine: ReportEngineItem; preset: string } | null>(null);
  const [openedReportId, setOpenedReportId] = useState<string | null>(null);

  const engines = reportsQuery.data?.engines ?? [];

  useEffect(() => {
    if (!initialReportId || openedReportId === initialReportId || engines.length === 0) {
      return;
    }

    const mapped = REPORT_LINK_MAP[initialReportId];
    const targetEngineId = mapped?.engineId ?? initialReportId;
    const matched = engines.find((e) => e.id === targetEngineId);

    if (matched) {
      setActiveRunner({
        engine: matched,
        preset: mapped?.preset ?? matched.samplePresets[0] ?? matched.name,
      });
      setOpenedReportId(initialReportId);
    }
  }, [initialReportId, openedReportId, engines]);
  const engineIds = useMemo(() => new Set(engines.map((e) => e.id)), [engines]);
  const favKeys = useMemo(
    () => (smartQuery.data?.favouriteReports ?? []).filter((k) => engineIds.has(k.split(':')[0] ?? '')),
    [smartQuery.data?.favouriteReports, engineIds]
  );
  const favSet = useMemo(() => new Set(favKeys), [favKeys]);
  const categories = useMemo(() => ['all', ...Array.from(new Set(engines.map((e) => e.category)))], [engines]);

  const filteredEngines = useMemo(
    () =>
      engines.filter((engine) => {
        if (activeTab === 'analytical' && !['analytical', 'management', 'financial', 'governance'].includes(engine.category)) {
          return false;
        }

        if (selectedCategory !== 'all' && engine.category !== selectedCategory) {
          return false;
        }

        if (!searchQuery.trim()) {
          return true;
        }

        const term = searchQuery.toLowerCase();

        return (
          engine.name.toLowerCase().includes(term) ||
          engine.description.toLowerCase().includes(term) ||
          engine.samplePresets.some((preset) => preset.toLowerCase().includes(term))
        );
      }),
    [engines, activeTab, selectedCategory, searchQuery]
  );

  async function handleToggleStar(reportKey: string) {
    try {
      const res = await toggleStarMut.mutateAsync(reportKey);

      toast.success(res.starred ? 'Pinned to Favourites' : 'Removed from Favourites');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  if (reportsQuery.isError && !reportsQuery.data) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>Failed to load reports catalog: {(reportsQuery.error as Error).message}</span>
        <Button size="xs" variant="outline" onClick={() => void reportsQuery.refetch()}>{t.retryLabel}</Button>
      </div>
    );
  }

  if (reportsQuery.isPending || !reportsQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading reports center...</div>;
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Reports Center"
        subtitle={`${reportsQuery.data.totalPresets} live financial & business reports across ${reportsQuery.data.totalEngines} categories. Star your daily reports to keep them on the Favourites tab.`}
        actions={
          <Badge color="emerald">
            <CheckCircle2 className="size-3.5" /> Plan: {PLAN_LABELS[reportsQuery.data.planCode] ?? reportsQuery.data.planCode}
          </Badge>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-100/80 p-0.5 dark:border-white/10 dark:bg-white/5">
          {[
            { id: 'favourites', label: `Favourites (${favKeys.length})` },
            { id: 'general', label: 'General Reports' },
            { id: 'analytical', label: 'Analytical Reports' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={
                activeTab === tab.id
                  ? 'inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-zinc-950 shadow-2xs dark:bg-zinc-800 dark:text-white'
                  : 'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white'
              }
            >
              {tab.id === 'favourites' && <Star className="size-3.5 fill-amber-400 text-amber-500" />}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        <div className="relative min-w-[240px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-2.5 size-4 text-zinc-400" />
          <Input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);

              if (e.target.value.trim() && activeTab === 'favourites') {
                setActiveTab('general');
              }
            }}
            placeholder="Search reports (Customer Statement, Stock, Profit & Loss)..."
            hasLeadingIcon
          />
        </div>
      </div>

      {activeTab === 'favourites' ? (
        <ReportsFavouritesGrid
          favouriteKeys={favKeys}
          engines={engines}
          onRun={(engine, preset) => setActiveRunner({ engine, preset })}
          onToggleStar={(k) => void handleToggleStar(k)}
        />
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((category) => (
              <Button
                key={category}
                size="xs"
                variant={selectedCategory === category ? 'dark' : 'outline'}
                onClick={() => setSelectedCategory(category)}
                className="shrink-0 capitalize"
              >
                {category.replace('_', ' ')}
              </Button>
            ))}
          </div>
          <div className="divide-y divide-zinc-950/5 overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-zinc-900/60">
            {filteredEngines.map((engine) => (
              <ReportEngineRow
                key={engine.id}
                engine={engine}
                favouriteSet={favSet}
                onRunEngine={(eng, preset) => setActiveRunner({ engine: eng, preset: preset ?? eng.samplePresets[0] ?? eng.name })}
                onToggleStar={(k) => void handleToggleStar(k)}
              />
            ))}
          </div>
        </>
      )}

        <SheetDialog isOpen={Boolean(activeRunner)} onClose={() => setActiveRunner(null)} title={activeRunner?.engine.name ?? 'Run Report'}>
          {activeRunner && <ReportRunnerDrawer key={`${activeRunner.engine.id}:${activeRunner.preset}`} engine={activeRunner.engine} initialPreset={activeRunner.preset} />}
        </SheetDialog>
    </div>
  );
}
