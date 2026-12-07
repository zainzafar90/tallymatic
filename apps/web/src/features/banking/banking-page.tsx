import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowLeftRight, FileCheck2, Plus, Receipt, Scale } from 'lucide-react';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { AccountFormDrawer, type EditableAccountSeed } from '../accounting/account-form-drawer';
import { BankAccountLedgerDrawer } from './bank-account-ledger-drawer';
import { BankAccountsGrid } from './bank-accounts-grid';
import { BankActivityTable } from './bank-activity-table';
import { BankReconciliationPanel } from './bank-reconciliation-panel';
import { BankingActionDrawer, type BankingDrawerMode } from './banking-action-drawer';
import { BankingPdcPanel } from './banking-pdc-panel';
import { ChequeBooksPanel } from './cheque-books-panel';
import { useBankActivity, useBankingOverview } from './banking.queries';

type BankingTab = 'accounts' | 'cheques' | 'reconcile' | 'books';

export interface BankingPageProps {
  initialAction?: NavActionValue;
  initialTab?: string;
  initialBankAccountId?: string;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

const VALID_BANKING_TABS = new Set<string>(['accounts', 'cheques', 'reconcile', 'books']);

export function BankingPage({
  initialAction,
  initialTab,
  initialBankAccountId,
  actionSeq,
  onConsumeAction,
}: BankingPageProps) {
  const startTab: BankingTab = initialTab && VALID_BANKING_TABS.has(initialTab) ? (initialTab as BankingTab) : 'accounts';
  const [tab, setTab] = useState<BankingTab>(startTab);
  const [drawerMode, setDrawerMode] = useState<BankingDrawerMode | null>(null);
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [editingBank, setEditingBank] = useState<EditableAccountSeed | null>(null);
  const [ledgerBankId, setLedgerBankId] = useState<string | null>(null);
  const [reconcileBankId, setReconcileBankId] = useState<string | undefined>(initialBankAccountId);

  const { t } = useLocale();
  const bankingQuery = useBankingOverview();
  const activityQuery = useBankActivity();

  useEffect(() => {
    if (initialTab && VALID_BANKING_TABS.has(initialTab)) {
      setTab(initialTab as BankingTab);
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
    return <div className="py-10 text-center text-sm text-zinc-500">Loading banks &amp; cash accounts...</div>;
  }

  if (bankingQuery.isError || !bankingQuery.data) {
    return (
      <QueryErrorState
        title="Failed to load bank & cash accounts"
        error={bankingQuery.error}
        onRetry={() => void bankingQuery.refetch()}
      />
    );
  }

  const data = bankingQuery.data;
  const bankSections = data.bankSectionId
    ? [{ id: data.bankSectionId, code: '2309', name: 'Cash & Bank', category: 'asset' }]
    : [];

  function openNewBank() {
    setEditingBank(null);
    setAccountDrawerOpen(true);
  }

  function openEditBank(acct: (typeof data.bankAccounts)[number]) {
    setEditingBank({ ...acct, isBankOrCash: true, status: 'active' });
    setAccountDrawerOpen(true);
  }

  const activityRows = activityQuery.data?.rows ?? [];

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Banks, Cash & Cheques"
        subtitle="Manage cash registers & bank accounts, record money in/out, transfer funds, track post-dated cheques, and reconcile bank statements."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerMode('expense')}>
              <Receipt className="size-4" />
              <span>Expense</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerMode('receipt')}>
              <ArrowDownLeft className="size-4" />
              <span>Other Receipt</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerMode('transfer')}>
              <ArrowLeftRight className="size-4" />
              <span>Transfer</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerMode('contra')}>
              <Scale className="size-4" />
              <span>Party Offset</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerMode('pdc')}>
              <FileCheck2 className="size-4" />
              <span>Add Cheque</span>
            </Button>
            <Button size="sm" variant="primary" onClick={openNewBank} disabled={!data.bankSectionId}>
              <Plus className="size-4" />
              <span>Add Bank / Cash</span>
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap gap-1 rounded-xl border border-zinc-950/10 bg-zinc-50 p-1 dark:border-white/10 dark:bg-white/5">
        {([
          { id: 'accounts', label: `Bank & Cash Accounts (${data.bankAccounts.length})` },
          { id: 'cheques', label: `Post-Dated Cheques (${data.summary.pendingPdcCount})` },
          { id: 'reconcile', label: 'Bank Reconciliation' },
          { id: 'books', label: 'Cheque Books' },
        ] as const).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={
              tab === item.id
                ? 'cursor-pointer rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white dark:bg-white dark:text-zinc-950'
                : 'cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white'
            }
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'accounts' && (
        <div className="space-y-5">
          <BankAccountsGrid
            accounts={data.bankAccounts}
            currencyPrefix={t.currencyPrefix}
            onEdit={openEditBank}
            onViewLedger={(acct) => setLedgerBankId(acct.id)}
            onReconcile={(acct) => {
              setReconcileBankId(acct.id);
              setTab('reconcile');
            }}
          />

          <BankActivityTable rows={activityRows} currencyPrefix={t.currencyPrefix} />
        </div>
      )}

      {tab === 'cheques' && (
        <BankingPdcPanel pdcs={data.pdcs} today={data.today} currencyPrefix={t.currencyPrefix} />
      )}

      {tab === 'reconcile' && (
        <BankReconciliationPanel
          bankAccounts={data.bankAccounts}
          initialBankId={reconcileBankId}
          today={data.today}
          currencyPrefix={t.currencyPrefix}
        />
      )}

      {tab === 'books' && <ChequeBooksPanel bankAccounts={data.bankAccounts} />}

      {drawerMode && (
        <BankingActionDrawer isOpen mode={drawerMode} data={data} onClose={() => setDrawerMode(null)} />
      )}
      <BankAccountLedgerDrawer
        bankAccountId={ledgerBankId}
        currencyPrefix={t.currencyPrefix}
        onClose={() => setLedgerBankId(null)}
      />
      {accountDrawerOpen && bankSections.length > 0 && (
        <AccountFormDrawer
          isOpen
          isBankOnly
          sections={bankSections}
          defaultSectionId={data.bankSectionId ?? undefined}
          suggestedCode={data.nextBankCode}
          today={data.today}
          editing={editingBank}
          onClose={() => setAccountDrawerOpen(false)}
        />
      )}
    </div>
  );
}
