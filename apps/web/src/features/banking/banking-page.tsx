import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { AccountFormDrawer, type EditableAccountSeed } from '../accounting/account-form-drawer';
import { BankAccountLedgerDrawer } from './bank-account-ledger-drawer';
import { BankAccountsGrid } from './bank-accounts-grid';
import { BankActivityTable } from './bank-activity-table';
import { BankReconciliationPanel } from './bank-reconciliation-panel';
import { BankingActionDrawer, type BankingDrawerMode } from './banking-action-drawer';
import { BankingPageHeader } from './banking-page-header';
import { BankingPdcPanel } from './banking-pdc-panel';
import { VALID_VIEWS, VIEW_TYPE_FILTER, type BankingViewMode } from './banking-view-config';
import { ChequeBooksPanel } from './cheque-books-panel';
import { useBankActivity, useBankingOverview } from './banking.queries';

export interface BankingPageProps {
  initialAction?: NavActionValue;
  initialTab?: string;
  initialBankAccountId?: string;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

export function BankingPage({
  initialAction,
  initialTab,
  initialBankAccountId,
  actionSeq,
  onConsumeAction,
}: BankingPageProps) {
  const startView: BankingViewMode = initialTab && VALID_VIEWS.has(initialTab) ? (initialTab as BankingViewMode) : 'accounts';
  const [view, setView] = useState<BankingViewMode>(startView);
  const [drawerMode, setDrawerMode] = useState<BankingDrawerMode | null>(null);
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [editingBank, setEditingBank] = useState<EditableAccountSeed | null>(null);
  const [ledgerBankId, setLedgerBankId] = useState<string | null>(null);
  const [reconcileBankId, setReconcileBankId] = useState<string | undefined>(initialBankAccountId);

  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('banking');
  const bankingQuery = useBankingOverview();
  const activityQuery = useBankActivity();

  useEffect(() => {
    if (initialTab && VALID_VIEWS.has(initialTab)) {
      setView(initialTab as BankingViewMode);
    }

    if (initialBankAccountId) {
      setReconcileBankId(initialBankAccountId);
    }
  }, [initialTab, initialBankAccountId, actionSeq]);

  useEffect(() => {
    if (initialAction === 'new') {
      setEditingBank(null);
      setAccountDrawerOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  if (bankingQuery.isPending && !bankingQuery.data) {
    return <PageSkeleton variant="table" label={t('page.loading')} />;
  }

  if (bankingQuery.isError || !bankingQuery.data) {
    return <QueryErrorState title={t('page.loadFailed')} error={bankingQuery.error} onRetry={() => void bankingQuery.refetch()} />;
  }

  const data = bankingQuery.data;
  const bankSections = data.bankSectionId ? [{ id: data.bankSectionId, code: '2309', name: 'Cash & Bank', category: 'asset' }] : [];
  const allRows = activityQuery.data?.rows ?? [];
  const typeFilter = VIEW_TYPE_FILTER[view];
  const visibleRows = typeFilter
    ? allRows.filter((row) => typeFilter.some((code) => row.voucherType.toUpperCase().includes(code) || row.voucherNo.toUpperCase().startsWith(code)))
    : allRows;

  function handlePrimaryAction() {
    if (view === 'payments') {
      setDrawerMode('expense');
    } else if (view === 'receipts') {
      setDrawerMode('receipt');
    } else if (view === 'transfers') {
      setDrawerMode('transfer');
    } else if (view === 'contra') {
      setDrawerMode('contra');
    } else if (view === 'cheques') {
      setDrawerMode('pdc');
    } else {
      setEditingBank(null);
      setAccountDrawerOpen(true);
    }
  }

  function openNewBank() {
    setEditingBank(null);
    setAccountDrawerOpen(true);
  }

  function openEditBank(acct: (typeof data.bankAccounts)[number]) {
    setEditingBank({ ...acct, isBankOrCash: true, status: 'active' });
    setAccountDrawerOpen(true);
  }

  function handleReconcileAccount(acct: (typeof data.bankAccounts)[number]) {
    setReconcileBankId(acct.id);
    setView('reconcile');
  }

  return (
    <div className="space-y-4">
      <BankingPageHeader
        view={view}
        data={data}
        onOpenDrawer={setDrawerMode}
        onNewBank={openNewBank}
        onPrimary={handlePrimaryAction}
        onChangeView={setView}
      />

      {view === 'accounts' && (
        <div className="space-y-5">
          <BankAccountsGrid
            accounts={data.bankAccounts}
            currencyPrefix={currencyPrefix}
            onEdit={openEditBank}
            onViewLedger={(acct) => setLedgerBankId(acct.id)}
            onReconcile={handleReconcileAccount}
          />
          <BankActivityTable rows={allRows} currencyPrefix={currencyPrefix} />
        </div>
      )}

      {(view === 'payments' || view === 'receipts' || view === 'transfers' || view === 'contra') && (
        <BankActivityTable rows={visibleRows} currencyPrefix={currencyPrefix} />
      )}

      {view === 'cheques' && <BankingPdcPanel pdcs={data.pdcs} today={data.today} currencyPrefix={currencyPrefix} />}
      {view === 'reconcile' && (
        <BankReconciliationPanel bankAccounts={data.bankAccounts} initialBankId={reconcileBankId} today={data.today} currencyPrefix={currencyPrefix} />
      )}
      {view === 'books' && <ChequeBooksPanel bankAccounts={data.bankAccounts} />}

      {drawerMode && <BankingActionDrawer isOpen mode={drawerMode} data={data} onClose={() => setDrawerMode(null)} />}
      <BankAccountLedgerDrawer bankAccountId={ledgerBankId} currencyPrefix={currencyPrefix} onClose={() => setLedgerBankId(null)} />
      {accountDrawerOpen && bankSections.length > 0 && (
        <AccountFormDrawer
          isOpen isBankOnly sections={bankSections} defaultSectionId={data.bankSectionId ?? undefined}
          suggestedCode={data.nextBankCode} today={data.today} editing={editingBank} onClose={() => setAccountDrawerOpen(false)}
        />
      )}
    </div>
  );
}
