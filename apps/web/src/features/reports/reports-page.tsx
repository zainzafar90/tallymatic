import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useUrlParam } from '../../app/url-state';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { SectionHeader } from '../../components/ui/section-header';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useSmartSettings, useToggleFavouriteReportMutation } from '../settings/smart-settings.queries';
import { ReportEngineRow } from './report-engine-row';
import { useReportLabels } from './report-labels';
import { ReportRunnerDrawer } from './report-runner-drawer';
import { ReportsFavouritesGrid } from './reports-favourites-grid';
import { ReportsToolbar } from './reports-toolbar';
import { useReportsCatalog } from './reports.queries';
import type { ReportEngineItem } from './reports.types';
import { apiErrorMessage } from '../../app/api-error-message';

export interface ReportsPageProps {
  initialReportId?: string;
}

const REPORT_LINK_MAP: Record<string, { engineId: string; preset: string }> = {
  ar_aging: { engineId: 'receivables_aging', preset: 'Aged Debtors Summary' },
  ap_aging: { engineId: 'purchase_payables', preset: 'Aged Creditors Summary' },
  profit_and_loss: { engineId: 'financial_statements', preset: 'Profit & Loss Account' },
};

export function ReportsPage({ initialReportId }: ReportsPageProps) {
  const { t } = useTranslation(['reports', 'common']);
  const labels = useReportLabels();
  const reportsQuery = useReportsCatalog();
  const smartQuery = useSmartSettings();
  const toggleStarMut = useToggleFavouriteReportMutation();

  const [activeTab, setActiveTab] = useUrlParam('rtab', 'favourites');
  const [searchQuery, setSearchQuery] = useUrlParam('rq', '');
  const [selectedCategory, setSelectedCategory] = useUrlParam('cat', 'all');
  const [activeRunner, setActiveRunner] = useState<{ engine: ReportEngineItem; preset: string } | null>(null);
  const [openedReportId, setOpenedReportId] = useState<string | null>(null);

  const engines = useMemo(() => reportsQuery.data?.engines ?? [], [reportsQuery.data?.engines]);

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

  const filteredEngines = engines.filter((engine) => {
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
      labels.engineName(engine).toLowerCase().includes(term) ||
      engine.samplePresets.some(
        (preset) => preset.toLowerCase().includes(term) || labels.presetLabel(engine.id, preset).toLowerCase().includes(term)
      )
    );
  });

  async function handleToggleStar(reportKey: string) {
    try {
      const res = await toggleStarMut.mutateAsync(reportKey);

      toast.success(res.starred ? t('toast.pinned') : t('toast.unpinned'));
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  if (reportsQuery.isError && !reportsQuery.data) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>{t('loadFailed', { message: apiErrorMessage(reportsQuery.error) })}</span>
        <Button size="xs" variant="outline" onClick={() => void reportsQuery.refetch()}>{t('common:actions.retry')}</Button>
      </div>
    );
  }

  if (reportsQuery.isPending || !reportsQuery.data) {
    return <PageSkeleton variant="split" label={t('loading')} />;
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title={t('title')}
        subtitle={t('subtitle', {
          presets: t('presetCount', { count: reportsQuery.data.totalPresets }),
          engines: t('engineCount', { count: reportsQuery.data.totalEngines }),
        })}
        actions={
          <Badge color="emerald">
            <CheckCircle2 className="size-3.5" /> {t('plan', { plan: labels.planLabel(reportsQuery.data.planCode) })}
          </Badge>
        }
      />

      <ReportsToolbar
        activeTab={activeTab}
        favouriteCount={favKeys.length}
        searchQuery={searchQuery}
        onChangeTab={setActiveTab}
        onChangeSearch={setSearchQuery}
      />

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
                className="shrink-0"
              >
                {category === 'all' ? t('common:choices.all') : labels.categoryLabel(category)}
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

        <SheetDialog isOpen={Boolean(activeRunner)} onClose={() => setActiveRunner(null)} size="2xl" title={activeRunner ? labels.engineName(activeRunner.engine) : t('runner.run')}>
          {activeRunner && <ReportRunnerDrawer key={`${activeRunner.engine.id}:${activeRunner.preset}`} engine={activeRunner.engine} initialPreset={activeRunner.preset} />}
        </SheetDialog>
    </div>
  );
}
