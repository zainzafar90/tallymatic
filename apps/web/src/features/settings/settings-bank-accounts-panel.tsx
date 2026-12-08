import { useState } from 'react';
import { ArrowRight, Landmark, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { AccountFormDrawer, type EditableAccountSeed } from '../accounting/account-form-drawer';
import { BankAccountLedgerDrawer } from '../banking/bank-account-ledger-drawer';
import { BankAccountsGrid } from '../banking/bank-accounts-grid';
import { useBankingOverview } from '../banking/banking.queries';
import type { BankBalanceDto } from '../banking/banking.types';

export interface SettingsBankAccountsPanelProps {
  onNavigate: NavigateFn;
}

export function SettingsBankAccountsPanel({ onNavigate }: SettingsBankAccountsPanelProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('settings');
  const bankingQuery = useBankingOverview();
  const [formOpen, setFormOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<EditableAccountSeed | null>(null);
  const [ledgerBankId, setLedgerBankId] = useState<string | null>(null);

  if (bankingQuery.isPending && !bankingQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">{t('bank.loading')}</div>;
  }

  if (bankingQuery.isError || !bankingQuery.data) {
    return (
      <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        {t('bank.loadFailed')}
      </div>
    );
  }

  const data = bankingQuery.data;
  const totalBalance = data.bankAccounts.reduce((sum, acct) => sum + acct.balance, 0);
  const bankSections = data.bankSectionId
    ? [{ id: data.bankSectionId, code: '2309', name: t('bank.sectionName'), category: 'asset' }]
    : [];

  function openAddBank() {
    setEditingAccount(null);
    setFormOpen(true);
  }

  function openEditBank(acct: BankBalanceDto) {
    setEditingAccount({
      id: acct.id,
      code: acct.code,
      name: acct.name,
      sectionId: data.bankSectionId ?? '',
      isBankOrCash: true,
      allowPaymentReceipt: true,
      allowOverdraft: acct.allowOverdraft,
      bankName: acct.bankName,
      bankAccountNo: acct.bankAccountNo,
      iban: acct.iban,
      isSystemAccount: acct.isSystemAccount,
      status: 'active',
    });
    setFormOpen(true);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-950/10 bg-white p-5 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Landmark className="size-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">
              {t('bank.title', { count: data.bankAccounts.length })}
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t('bank.combined')} <strong className="font-mono-num text-zinc-900 dark:text-white">{formatDisplayCurrency(totalBalance, currencyPrefix)}</strong> · {t('bank.usedAcross')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => onNavigate('banking')}>
            <span>{t('bank.openBanking')}</span>
            <ArrowRight className="size-3.5 rtl:rotate-180" />
          </Button>
          <Button size="sm" onClick={openAddBank}>
            <Plus className="size-4" />
            <span>{t('bank.add')}</span>
          </Button>
        </div>
      </div>

      <BankAccountsGrid
        accounts={data.bankAccounts}
        currencyPrefix={currencyPrefix}
        onEdit={openEditBank}
        onViewLedger={(acct) => setLedgerBankId(acct.id)}
        onReconcile={(acct) => onNavigate('banking', { bankingTab: 'reconcile', bankAccountId: acct.id })}
      />

      <AccountFormDrawer
        key={editingAccount?.id ?? (formOpen ? 'new-bank-settings' : 'closed')}
        isOpen={formOpen}
        sections={bankSections}
        defaultSectionId={data.bankSectionId ?? undefined}
        suggestedCode={data.nextBankCode}
        isBankOnly
        today={data.today}
        editing={editingAccount}
        onClose={() => {
          setFormOpen(false);
          setEditingAccount(null);
        }}
      />

      <BankAccountLedgerDrawer
        bankAccountId={ledgerBankId}
        currencyPrefix={currencyPrefix}
        onClose={() => setLedgerBankId(null)}
      />
    </div>
  );
}
