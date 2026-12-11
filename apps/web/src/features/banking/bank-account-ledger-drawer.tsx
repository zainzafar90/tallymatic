import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { DateText } from '../../components/ui/date-text';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { TableContainer } from '../../components/ui/table-container';
import { useBankAccountLedger } from './banking.queries';
import { bankVoucherLabel } from './banking-voucher-types';

const LEDGER_PAGE_SIZE = 50;

export interface BankAccountLedgerDrawerProps {
  bankAccountId: string | null;
  currencyPrefix: string;
  onClose: () => void;
}

export function BankAccountLedgerDrawer({
  bankAccountId,
  currencyPrefix,
  onClose,
}: BankAccountLedgerDrawerProps) {
  const { t } = useTranslation(['banking', 'common']);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(0);
  const query = useBankAccountLedger(bankAccountId, fromDate || undefined, toDate || undefined, {
    limit: LEDGER_PAGE_SIZE,
    offset: page * LEDGER_PAGE_SIZE,
  });
  const data = query.data;

  function handleFromDate(next: string) {
    setFromDate(next);
    setPage(0);
  }

  function handleToDate(next: string) {
    setToDate(next);
    setPage(0);
  }

  const acctNoSuffix = data?.account.bankAccountNo ? ` · ${data.account.bankAccountNo}` : '';
  const ccyLabel = data?.account.currencyCode && data.account.currencyCode !== 'PKR' ? data.account.currencyCode : '';
  const baseSubtitle = data?.account.bankName ? `${data.account.bankName}${acctNoSuffix}` : '';
  const ledgerSubtitle = [baseSubtitle, ccyLabel].filter(Boolean).join(' · ') || undefined;
  const displayPrefix = ccyLabel || currencyPrefix;

  return (
    <SheetDialog
      isOpen={Boolean(bankAccountId)}
      title={data ? t('banking:ledger.title', { name: data.account.name }) : t('banking:ledger.titleDefault')}
      subtitle={ledgerSubtitle}
      size="2xl"
      layout="fill"
      onClose={onClose}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <div className="grid shrink-0 grid-cols-2 gap-3">
          <Input id="bl-from" type="date" label={t('banking:ledger.fromDate')} value={fromDate} onChange={(e) => handleFromDate(e.target.value)} />
          <Input id="bl-to" type="date" label={t('banking:ledger.toDate')} value={toDate} onChange={(e) => handleToDate(e.target.value)} />
        </div>

        {query.isPending && (
          <p className="py-8 text-center text-sm text-zinc-500">{t('banking:ledger.loading')}</p>
        )}

        {data && (
          <>
            <div className="grid shrink-0 grid-cols-2 gap-3 rounded-xl border border-zinc-950/10 bg-zinc-50 p-3 text-xs dark:border-white/10 dark:bg-white/5">
              <div>
                <p className="text-zinc-500">{t('banking:ledger.opening')}</p>
                <p className="mt-0.5 font-mono-num text-sm font-bold text-zinc-950 dark:text-white">
                  {formatDisplayCurrency(data.openingBalance, displayPrefix)}
                </p>
              </div>
              <div className="text-end">
                <p className="text-zinc-500">{t('banking:ledger.closing')}</p>
                <p className="mt-0.5 font-mono-num text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  {formatDisplayCurrency(data.closingBalance, displayPrefix)}
                </p>
              </div>
            </div>

            <p className="font-mono-num text-xs text-zinc-500">
              {t('banking:ledger.totals', {
                moneyIn: formatDisplayCurrency(data.totalMoneyIn, displayPrefix),
                moneyOut: formatDisplayCurrency(data.totalMoneyOut, displayPrefix),
                ending: formatDisplayCurrency(data.endingBalance, displayPrefix),
              })}
            </p>

            <TableContainer stickyHeader>
              <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
                <thead className="uppercase text-zinc-500 dark:text-zinc-400">
                  <tr>
                    <th className="px-3 py-2 text-start">{t('common:fields.date')}</th>
                    <th className="px-3 py-2 text-start">{t('banking:columns.typeRef')}</th>
                    <th className="px-3 py-2 text-start">{t('common:fields.description')}</th>
                    <th className="px-3 py-2 text-end">{t('banking:columns.moneyIn')}</th>
                    <th className="px-3 py-2 text-end">{t('banking:columns.moneyOut')}</th>
                    <th className="px-3 py-2 text-end">{t('common:fields.balance')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                  {data.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-zinc-500">
                        {t('banking:ledger.empty')}
                      </td>
                    </tr>
                  ) : (
                    data.rows.map((row) => (
                      <tr key={row.id}>
                        <td className="whitespace-nowrap px-3 py-2 font-mono-num text-zinc-500"><DateText value={row.entryDate} /></td>
                        <td className="px-3 py-2">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">{bankVoucherLabel((key) => t(`banking:${key}`), row.voucherType, row.typeLabel)}</span>
                          <span className="ms-1.5 font-mono-num text-[11px] text-zinc-400">{row.voucherNo}</span>
                        </td>
                        <td className="max-w-[200px] truncate px-3 py-2 text-zinc-600 dark:text-zinc-300">{row.description}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num text-emerald-600 dark:text-emerald-400">
                          {row.moneyIn > 0 ? formatDisplayCurrency(row.moneyIn, displayPrefix) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num text-rose-600 dark:text-rose-400">
                          {row.moneyOut > 0 ? formatDisplayCurrency(row.moneyOut, displayPrefix) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num font-semibold text-zinc-950 dark:text-white">
                          {formatDisplayCurrency(row.runningBalance, displayPrefix)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableContainer>

            <PaginationBar page={page} pageSize={LEDGER_PAGE_SIZE} total={data.totalRows} onPageChange={setPage} />
          </>
        )}
      </div>
    </SheetDialog>
  );
}
