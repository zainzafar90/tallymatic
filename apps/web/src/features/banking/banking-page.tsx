import { useEffect, useState } from 'react';
import { ArrowLeftRight, FileCheck2, Plus, Receipt, Scale } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { TableContainer } from '../../components/ui/table-container';
import { AccountFormDrawer, type EditableAccountSeed } from '../accounting/account-form-drawer';
import { BankAccountsGrid } from './bank-accounts-grid';
import { BankingActionDrawer, type BankingDrawerMode } from './banking-action-drawer';
import { ChequeBooksPanel } from './cheque-books-panel';
import { useBankingMutations, useBankingOverview } from './banking.queries';

const PDC_BADGE_COLORS: Record<string, 'zinc' | 'amber' | 'emerald' | 'rose'> = {
  received: 'zinc',
  presented: 'amber',
  cleared: 'emerald',
  returned: 'rose',
  stopped: 'rose',
  void: 'zinc',
};

export interface BankingPageProps {
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

export function BankingPage({ initialAction, actionSeq, onConsumeAction }: BankingPageProps) {
  const [drawerMode, setDrawerMode] = useState<BankingDrawerMode | null>(null);
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [editingBank, setEditingBank] = useState<EditableAccountSeed | null>(null);

  const { t } = useLocale();
  const bankingQuery = useBankingOverview();
  const mutations = useBankingMutations();

  useEffect(() => {
    if (initialAction === 'new') {
      setEditingBank(null);
      setAccountDrawerOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  if (bankingQuery.isPending && !bankingQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading banking &amp; PDC board...</div>;
  }

  if (bankingQuery.isError || !bankingQuery.data) {
    return (
      <QueryErrorState
        title="Failed to load banking balances"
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
    setEditingBank({
      ...acct,
      isBankOrCash: true,
      status: 'active',
    });
    setAccountDrawerOpen(true);
  }

  async function handlePdcAction(pdcId: string, event: 'PRESENT' | 'CLEAR' | 'BOUNCE' | 'STOP') {
    try {
      const res = await mutations.transitionPdc.mutateAsync({
        pdcId,
        payload: { event, actionDate: data.today, allocationMode: 'pro_rata' },
      });

      toast.success(
        res.pdc.settlementVoucherNo
          ? `PDC cleared and posted ${res.pdc.settlementVoucherNo}`
          : `PDC moved to ${res.pdc.status}`
      );
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Banking, PDCs & Treasury"
        subtitle="Live cashboxes, off-ledger Post-Dated Cheques (ledger posts only on Clear), transfers & contra"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setDrawerMode('expense')}>
              <Receipt className="size-4" />
              <span>Expense</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerMode('transfer')}>
              <ArrowLeftRight className="size-4" />
              <span>Transfer</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerMode('contra')}>
              <Scale className="size-4" />
              <span>Contra</span>
            </Button>
            <Button size="sm" variant="outline" onClick={() => setDrawerMode('pdc')}>
              <FileCheck2 className="size-4" />
              <span>Log PDC</span>
            </Button>
            <Button size="sm" variant="primary" onClick={openNewBank} disabled={!data.bankSectionId}>
              <Plus className="size-4" />
              <span>Add Bank / Cash</span>
            </Button>
          </div>
        }
      />

      <BankAccountsGrid
        accounts={data.bankAccounts}
        currencyPrefix={t.currencyPrefix}
        onEdit={openEditBank}
      />

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-3 text-start">Cheque #</th>
              <th className="px-4 py-3 text-start">Party</th>
              <th className="px-4 py-3 text-start">Deposit</th>
              <th className="px-4 py-3 text-end">Amount</th>
              <th className="px-4 py-3 text-start">State</th>
              <th className="px-4 py-3 text-end">Lifecycle Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.pdcs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-zinc-500">
                  No post-dated cheques logged yet. Click &quot;Log PDC&quot; to track off-ledger cheques.
                </td>
              </tr>
            ) : (
              data.pdcs.map((pdc) => (
                <tr key={pdc.id}>
                  <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                    {pdc.direction} · {pdc.chequeNumber}
                  </td>
                  <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{pdc.partyName}</td>
                  <td className="px-4 py-3 font-mono-num text-xs text-zinc-500">{pdc.depositDate}</td>
                  <td className="px-4 py-3 text-end font-mono-num font-semibold">
                    {formatCurrency(pdc.amount, t.currencyPrefix)}
                  </td>
                  <td className="px-4 py-3">
                    <Badge color={PDC_BADGE_COLORS[pdc.status] ?? 'zinc'}>{pdc.status}</Badge>
                  </td>
                  <td className="px-4 py-3 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      {(pdc.status === 'received' || pdc.status === 'returned') && (
                        <Button size="xs" variant="outline" disabled={mutations.transitionPdc.isPending} onClick={() => void handlePdcAction(pdc.id, 'PRESENT')}>
                          Present
                        </Button>
                      )}
                      {pdc.status === 'presented' && (
                        <>
                          <Button size="xs" disabled={mutations.transitionPdc.isPending} onClick={() => void handlePdcAction(pdc.id, 'CLEAR')}>
                            Clear &amp; Post
                          </Button>
                          <Button size="xs" variant="outline" disabled={mutations.transitionPdc.isPending} onClick={() => void handlePdcAction(pdc.id, 'BOUNCE')}>
                            Bounce
                          </Button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      <ChequeBooksPanel bankAccounts={data.bankAccounts} />

      {drawerMode && (
        <BankingActionDrawer isOpen mode={drawerMode} data={data} onClose={() => setDrawerMode(null)} />
      )}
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
