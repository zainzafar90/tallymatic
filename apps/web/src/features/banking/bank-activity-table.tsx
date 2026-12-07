import { formatCurrency } from '../../app/format-currency';
import { DateText } from '../../components/ui/date-text';
import { TableContainer } from '../../components/ui/table-container';
import type { BankActivityRowDto } from './banking.types';

export interface BankActivityTableProps {
  rows: BankActivityRowDto[];
  currencyPrefix: string;
}

export function BankActivityTable({ rows, currencyPrefix }: BankActivityTableProps) {
  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Recent Bank &amp; Cash Transactions</h2>
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-3 py-2.5 text-start">Date</th>
              <th className="px-3 py-2.5 text-start">Account</th>
              <th className="px-3 py-2.5 text-start">Type / Number</th>
              <th className="px-3 py-2.5 text-start">Description</th>
              <th className="px-3 py-2.5 text-end">Money In</th>
              <th className="px-3 py-2.5 text-end">Money Out</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                  No cash or bank transactions yet.
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id}>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono-num text-zinc-500"><DateText value={row.entryDate} /></td>
                  <td className="px-3 py-2.5 font-medium text-zinc-900 dark:text-zinc-100">{row.bankAccountName}</td>
                  <td className="px-3 py-2.5">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">{row.typeLabel}</span>
                    <span className="ms-1.5 font-mono-num text-zinc-400">{row.voucherNo}</span>
                  </td>
                  <td className="max-w-xs truncate px-3 py-2.5 text-zinc-600 dark:text-zinc-300">{row.description}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono-num font-medium text-emerald-600 dark:text-emerald-400">
                    {row.moneyIn > 0 ? formatCurrency(row.moneyIn, currencyPrefix) : '—'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-end font-mono-num font-medium text-rose-600 dark:text-rose-400">
                    {row.moneyOut > 0 ? formatCurrency(row.moneyOut, currencyPrefix) : '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>
    </div>
  );
}
