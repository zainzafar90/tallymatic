import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, FileCheck2, Plus, Receipt, Scale } from 'lucide-react';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { ActionMenu } from '../../components/ui/action-menu';
import { Button } from '../../components/ui/button';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { AccountFormDrawer, type EditableAccountSeed } from '../accounting/account-form-drawer';
import { BankAccountLedgerDrawer } from './bank-account-ledger-drawer';
import { BankAccountsGrid } from './bank-accounts-grid';
import { BankActivityTable } from './bank-activity-table';
import { BankReconciliationPanel } from './bank-reconciliation-panel';
import { BankingActionDrawer, type BankingDrawerMode } from './banking-action-drawer';
import { BankingPdcPanel } from './banking-pdc-panel';
import { ChequeBooksPanel } from './cheque-books-panel';
import { useBankActivity, useBankingOverview } from './banking.queries';

export type BankingViewMode = 'accounts' | 'payments' | 'receipts' | 'transfers' | 'contra' | 'reconcile' | 'cheques' | 'books';

export interface BankingPageProps {
  initialAction?: NavActionValue;
  initialTab?: string;
  initialBankAccountId?: string;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const VALID_VIEWS = new Set<string>(['accounts', 'payments', 'receipts', 'transfers', 'contra', 'reconcile', 'cheques', 'books']);
const VIEW_TITLES: Record<BankingViewMode, string> = {
  accounts: 'Account Balances',
  payments: 'Other Payments',
  receipts: 'Other Receipts',
  transfers: 'Transfers',
  contra: 'Contra Payments',
  reconcile: 'Bank Reconciliation',
  cheques: 'Post-Dated Cheques',
  books: 'Cheque Books',
};
const VIEW_TYPE_FILTER: Partial<Record<BankingViewMode, string[]>> = {
  payments: ['EP', 'VP', 'RSR'],
  receipts: ['ER', 'SR', 'RVP'],
  transfers: ['TRI', 'TRO', 'TR'],
  contra: ['CN', 'CONTRA'],
};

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

  const { t } = useLocale();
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
    return <div className="py-10 text-center text-sm text-zinc-500">Loading bank &amp; cash accounts...</div>;
  }

  if (bankingQuery.isError || !bankingQuery.data) {
    return <QueryErrorState title="Failed to load bank & cash accounts" error={bankingQuery.error} onRetry={() => void bankingQuery.refetch()} />;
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

  const primaryLabels: Record<BankingViewMode, string> = {
    accounts: 'New Account',
    payments: 'New Payment',
    receipts: 'New Receipt',
    transfers: 'New Transfer',
    contra: 'New Contra',
    reconcile: 'New Account',
    cheques: 'Add Cheque',
    books: 'New Account',
  };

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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">{VIEW_TITLES[view]}</h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {data.bankAccounts.length} bank &amp; cash account(s) · {data.summary.pendingPdcCount} pending cheque(s)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ActionMenu
            label="Record Entry"
            items={[
              { label: 'Other Payment / Expense', icon: <Receipt className="size-3.5 text-zinc-400" />, onClick: () => setDrawerMode('expense') },
              { label: 'Other Receipt', icon: <ArrowDownLeft className="size-3.5 text-zinc-400" />, onClick: () => setDrawerMode('receipt') },
              { label: 'Bank / Cash Transfer', icon: <ArrowLeftRight className="size-3.5 text-zinc-400" />, onClick: () => setDrawerMode('transfer') },
              { label: 'Contra (Party Offset)', icon: <Scale className="size-3.5 text-zinc-400" />, onClick: () => setDrawerMode('contra') },
              { label: 'Post-Dated Cheque', icon: <FileCheck2 className="size-3.5 text-zinc-400" />, onClick: () => setDrawerMode('pdc') },
              { label: 'Add Bank / Cash Account', icon: <Plus className="size-3.5 text-zinc-400" />, disabled: !data.bankSectionId, onClick: openNewBank },
            ]}
          />
          <Button size="sm" variant="primary" onClick={handlePrimaryAction} disabled={view === 'accounts' && !data.bankSectionId}>
            <Plus className="size-3.5" /> {primaryLabels[view]}
          </Button>
        </div>
      </div>

      {(view === 'cheques' || view === 'books') && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" variant={view === 'cheques' ? 'dark' : 'outline'} onClick={() => setView('cheques')}>Post-Dated Cheques ({data.summary.pendingPdcCount})</Button>
          <Button size="xs" variant={view === 'books' ? 'dark' : 'outline'} onClick={() => setView('books')}>Cheque Books</Button>
        </div>
      )}

      {view === 'accounts' && (
        <div className="space-y-5">
          <BankAccountsGrid
            accounts={data.bankAccounts}
            currencyPrefix={t.currencyPrefix}
            onEdit={openEditBank}
            onViewLedger={(acct) => setLedgerBankId(acct.id)}
            onReconcile={handleReconcileAccount}
          />
          <BankActivityTable rows={allRows} currencyPrefix={t.currencyPrefix} />
        </div>
      )}

      {(view === 'payments' || view === 'receipts' || view === 'transfers' || view === 'contra') && (
        <BankActivityTable rows={visibleRows} currencyPrefix={t.currencyPrefix} />
      )}

      {view === 'cheques' && <BankingPdcPanel pdcs={data.pdcs} today={data.today} currencyPrefix={t.currencyPrefix} />}
      {view === 'reconcile' && (
        <BankReconciliationPanel bankAccounts={data.bankAccounts} initialBankId={reconcileBankId} today={data.today} currencyPrefix={t.currencyPrefix} />
      )}
      {view === 'books' && <ChequeBooksPanel bankAccounts={data.bankAccounts} />}

      {drawerMode && <BankingActionDrawer isOpen mode={drawerMode} data={data} onClose={() => setDrawerMode(null)} />}
      <BankAccountLedgerDrawer bankAccountId={ledgerBankId} currencyPrefix={t.currencyPrefix} onClose={() => setLedgerBankId(null)} />
      {accountDrawerOpen && bankSections.length > 0 && (
        <AccountFormDrawer
          isOpen isBankOnly sections={bankSections} defaultSectionId={data.bankSectionId ?? undefined}
          suggestedCode={data.nextBankCode} today={data.today} editing={editingBank} onClose={() => setAccountDrawerOpen(false)}
        />
      )}
    </div>
  );
}
