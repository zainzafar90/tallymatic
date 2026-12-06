import { useMemo } from 'react';
import { CheckCircle2, Search } from 'lucide-react';
import { useLocale } from '../../app/locale-context';
import { useUrlParam } from '../../app/url-state';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { ReportEngineRow } from './report-engine-row';
import { useReportsCatalog } from './reports.queries';

export function ReportsPage() {
  const { t } = useLocale();
  const reportsQuery = useReportsCatalog();
  const [searchQuery, setSearchQuery] = useUrlParam('rq', '');
  const [selectedCategory, setSelectedCategory] = useUrlParam('cat', 'all');

  const engines = reportsQuery.data?.engines ?? [];
  const categories = useMemo(
    () => ['all', ...Array.from(new Set(engines.map((engine) => engine.category)))],
    [engines]
  );

  const filteredEngines = useMemo(
    () =>
      engines.filter((engine) => {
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
    [engines, selectedCategory, searchQuery]
  );

  if (reportsQuery.isError && !reportsQuery.data) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>Failed to load reports catalog: {(reportsQuery.error as Error).message}</span>
        <Button size="xs" variant="outline" onClick={() => void reportsQuery.refetch()}>
          {t.retryLabel}
        </Button>
      </div>
    );
  }

  if (reportsQuery.isPending || !reportsQuery.data) {
    return (
      <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
        Loading reports catalog...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title={`Reports Center — ${reportsQuery.data.totalPresets} Presets Across ${reportsQuery.data.totalEngines} Engines`}
        subtitle="100% Octal 399-report parity + Business Unit Settlement & Shelf-Warranty RMA engines. Upfront plan entitlements displayed."
        actions={
          <Badge color="emerald">
            <CheckCircle2 className="size-3.5" /> Plan: {reportsQuery.data.planCode}
          </Badge>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-3 size-4 text-zinc-400 sm:top-2.5" />
          <Input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search 413 reports (Annexure H1, Aged Debtors, Cash Accounting, Division)..."
            className="ps-9"
          />
        </div>
        <div className="flex flex-nowrap gap-1.5 overflow-x-auto pb-1">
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
      </div>

      <div className="divide-y divide-zinc-950/5 overflow-hidden rounded-xl border border-zinc-950/10 bg-white dark:divide-white/5 dark:border-white/10 dark:bg-zinc-900/60">
        {filteredEngines.map((engine) => (
          <ReportEngineRow key={engine.id} engine={engine} />
        ))}
      </div>
    </div>
  );
}
