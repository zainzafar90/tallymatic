import { useEffect, useState } from 'react';
import { CheckCircle2, FilePlus2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { NavActionValue } from '../../app/nav-items';
import { useUrlParam } from '../../app/url-state';
import { usePageParam } from '../../app/use-page-param';
import { useUrlPagedList } from '../../app/use-url-paged-list';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DatePicker } from '../../components/ui/date-picker';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import type { BusinessUnitSummary } from '../khata/khata.types';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { useAccountingStatements, useJournalRegister } from './accounting.queries';
import type { AccountingBasis } from './accounting.types';
import { ClearingLogPanel } from './clearing-log-panel';
import { CoaManagerPanel } from './coa-manager-panel';
import { DivisionSettlementStrip } from './division-settlement-strip';
import { JournalRegisterPanel } from './journal-register-panel';
import { ManualJournalDrawer } from './manual-journal-drawer';
import { NominalActivityTable } from './nominal-activity-table';
import { ProfitLossPanel } from './profit-loss-panel';
import { TrialBalanceTable } from './trial-balance-table';
import { apiErrorMessage } from '../../app/api-error-message';

const LIST_PAGE_SIZE = 50;

export interface AccountingPageProps {
  businessUnits: BusinessUnitSummary[];
  initialView?: 'ledger' | 'coa';
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

export function AccountingPage({ businessUnits, initialView, initialAction, actionSeq, onConsumeAction }: AccountingPageProps) {
  const { t } = useTranslation(['accounting', 'common']);
  const [rawBasis, setBasisParam] = useUrlParam('basis', 'accrual');
  const basis: AccountingBasis = rawBasis === 'cash' ? 'cash' : 'accrual';
  const [unitFilter, setUnitFilter] = useUrlParam('unit', '');
  const [view, setView] = useUrlParam('view', initialView ?? 'ledger');
  const [fromDate, setFromDateRaw] = useUrlParam('from', '');
  const [toDate, setToDateRaw] = useUrlParam('to', '');
  const journalList = useUrlPagedList('j', LIST_PAGE_SIZE);
  const [nominalPage, setNominalPage] = usePageParam('npage');
  const [isJvOpen, setIsJvOpen] = useState(false);
  const canAddJournal = hasSessionPermission(useSessionQuery().data, 'manual_journals', 'add');
  const statementsQuery = useAccountingStatements(basis, unitFilter, fromDate, toDate, {
    limit: LIST_PAGE_SIZE,
    offset: nominalPage * LIST_PAGE_SIZE,
  });
  const registerQuery = useJournalRegister({ ...journalList.params, dateFrom: fromDate || undefined, dateTo: toDate || undefined });
  const resetPages = (apply: (next: string) => void) => (next: string) => {
    apply(next);
    setNominalPage(0);
    journalList.setPage(0);
  };
  const setBasis = resetPages(setBasisParam);
  const setUnit = resetPages(setUnitFilter);
  const setFromDate = resetPages(setFromDateRaw);
  const setToDate = resetPages(setToDateRaw);

  useEffect(() => {
    if (initialView) {
      setView(initialView);
    }
  }, [initialView, actionSeq, setView]);

  useEffect(() => {
    if (initialAction === 'new') {
      setIsJvOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  if (statementsQuery.isError && !statementsQuery.data) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>{t('page.loadFailed', { message: apiErrorMessage(statementsQuery.error) })}</span>
        <Button size="xs" variant="outline" onClick={() => void statementsQuery.refetch()}>
          {t('common:actions.retry')}
        </Button>
      </div>
    );
  }

  if (statementsQuery.isPending || !statementsQuery.data) {
    return <PageSkeleton variant="table" label={t('page.loading')} />;
  }

  const data = statementsQuery.data;

  return (
    <div className="space-y-6">
      {statementsQuery.isError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/20 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300">
          <span>{t('page.refreshFailed', { message: apiErrorMessage(statementsQuery.error) })}</span>
          <Button size="xs" variant="outline" onClick={() => void statementsQuery.refetch()}>
            {t('common:actions.retry')}
          </Button>
        </div>
      )}

      <SectionHeader
        title={t('page.title')}
        subtitle={t('page.subtitle', {
          accounts: t('page.accounts', { count: data.coaCount }),
          lines: t('page.lines', { count: data.nominalActivityCount }),
        })}
        badge={
          data.trialBalance.isBalanced ? (
            <Badge color="emerald">
              <CheckCircle2 className="size-3.5" /> {t('page.booksBalanced')}
            </Badge>
          ) : null
        }
        actions={
          <>
            <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-white/5">
              <Button size="xs" variant={view !== 'coa' ? 'dark' : 'ghost'} onClick={() => setView('ledger')}>
                {t('page.ledgerTab')}
              </Button>
              <Button size="xs" variant={view === 'coa' ? 'dark' : 'ghost'} onClick={() => setView('coa')}>
                {t('page.coaTab')}
              </Button>
            </div>
            {view !== 'coa' && (
              <>
                <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-white/5">
                  <Button size="xs" variant={basis === 'accrual' ? 'dark' : 'ghost'} onClick={() => setBasis('accrual')}>
                    {t('page.accrual')}
                  </Button>
                  <Button size="xs" variant={basis === 'cash' ? 'dark' : 'ghost'} onClick={() => setBasis('cash')}>
                    {t('page.cash')}
                  </Button>
                </div>
                <DatePicker
                  compact
                  ariaLabel={t('page.fromAria')}
                  placeholder={t('page.fromPlaceholder')}
                  value={fromDate}
                  onChange={setFromDate}
                  className="w-[144px]"
                />
                <DatePicker
                  compact
                  ariaLabel={t('page.toAria')}
                  placeholder={t('page.toPlaceholder')}
                  value={toDate}
                  onChange={setToDate}
                  className="w-[144px]"
                />
                <Select
                  compact
                  ariaLabel={t('page.divisionAria')}
                  value={unitFilter}
                  options={[
                    { value: '', label: t('page.allDivisions') },
                    ...businessUnits.map((unit) => ({ value: unit.id, label: t('page.divisionOnly', { name: unit.name }) })),
                  ]}
                  onChange={setUnit}
                  className="min-w-36"
                />
              </>
            )}
            {registerQuery.data && canAddJournal && (
              <Button size="sm" variant="primary" onClick={() => setIsJvOpen(true)}>
                <FilePlus2 className="size-4" />
                <span>{t('page.manualJournal')}</span>
              </Button>
            )}
          </>
        }
      />

      {view === 'coa' ? (
        <CoaManagerPanel />
      ) : (
        <>
          <DivisionSettlementStrip businessUnits={businessUnits} />

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <TrialBalanceTable basis={basis} trialBalance={data.trialBalance} />
            <div className="space-y-4 lg:col-span-5">
              <ProfitLossPanel basis={basis} profitAndLoss={data.profitAndLoss} />
              <ClearingLogPanel clearings={data.clearings} />
            </div>
          </div>

          {registerQuery.data && <JournalRegisterPanel register={registerQuery.data} list={journalList} />}

          <NominalActivityTable rows={data.nominalRows} total={data.nominalActivityCount} page={nominalPage} pageSize={LIST_PAGE_SIZE} onPageChange={setNominalPage} />
        </>
      )}

      {registerQuery.data && canAddJournal && (
        <ManualJournalDrawer isOpen={isJvOpen} register={registerQuery.data} onClose={() => setIsJvOpen(false)} />
      )}
    </div>
  );
}
