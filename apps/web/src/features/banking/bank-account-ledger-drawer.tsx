import { useState } from 'react';
import { formatCurrency } from '../../app/format-currency';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { TableContainer } from '../../components/ui/table-container';
import { useBankAccountLedger } from './banking.queries';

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
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const query = useBankAccountLedger(bankAccountId, fromDate || undefined, toDate || undefined);
  const data = query.data;
  const acctNoSuffix = data?.account.bankAccountNo ? ` · ${data.account.bankAccountNo}` : '';
  const ledgerSubtitle = data?.account.bankName ? `${data.account.bankName}${acctNoSuffix}` : undefined;

  return (
    <SheetDialog
      isOpen={Boolean(bankAccountId)}
      title={data ? `${data.account.name} — Statement` : 'Account Statement'}
      subtitle={ledgerSubtitle}
      size="lg"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Input id="bl-from" type="date" label="From Date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input id="bl-to" type="date" label="To Date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>

        {query.isPending && (
          <p className="py-8 text-center text-sm text-zinc-500">Loading statement...</p>
        )}

        {data && (
          <>
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-zinc-950/10 bg-zinc-50 p-3 text-xs dark:border-white/10 dark:bg-white/5">
              <div>
                <p className="text-zinc-500">Opening Balance</p>
                <p className="mt-0.5 font-mono-num text-sm font-bold text-zinc-950 dark:text-white">
                  {formatCurrency(data.openingBalance, currencyPrefix)}
                </p>
              </div>
              <div className="text-end">
                <p className="text-zinc-500">Closing Balance</p>
                <p className="mt-0.5 font-mono-num text-sm font-bold text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(data.closingBalance, currencyPrefix)}
                </p>
              </div>
            </div>

            <TableContainer>
              <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
                <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                  <tr>
                    <th className="px-3 py-2 text-start">Date</th>
                    <th className="px-3 py-2 text-start">Type / Ref</th>
                    <th className="px-3 py-2 text-start">Description</th>
                    <th className="px-3 py-2 text-end">Money In</th>
                    <th className="px-3 py-2 text-end">Money Out</th>
                    <th className="px-3 py-2 text-end">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                  {data.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-zinc-500">
                        No transactions recorded in this date range.
                      </td>
                    </tr>
                  ) : (
                    data.rows.map((row) => (
                      <tr key={row.id}>
                        <td className="whitespace-nowrap px-3 py-2 font-mono-num text-zinc-500"><DateText value={row.entryDate} /></td>
                        <td className="px-3 py-2">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">{row.typeLabel}</span>
                          <span className="ms-1.5 font-mono-num text-[11px] text-zinc-400">{row.voucherNo}</span>
                        </td>
                        <td className="max-w-[200px] truncate px-3 py-2 text-zinc-600 dark:text-zinc-300">{row.description}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num text-emerald-600 dark:text-emerald-400">
                          {row.moneyIn > 0 ? formatCurrency(row.moneyIn, currencyPrefix) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num text-rose-600 dark:text-rose-400">
                          {row.moneyOut > 0 ? formatCurrency(row.moneyOut, currencyPrefix) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-end font-mono-num font-semibold text-zinc-950 dark:text-white">
                          {formatCurrency(row.runningBalance, currencyPrefix)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </TableContainer>
          </>
        )}
      </div>
    </SheetDialog>
  );
}
