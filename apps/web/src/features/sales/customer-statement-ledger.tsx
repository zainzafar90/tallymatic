import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { TableContainer } from '../../components/ui/table-container';
import type { CustomerStatementResponse } from './sales-activity.api';

export interface CustomerStatementLedgerProps {
  data: CustomerStatementResponse;
  currencyPrefix: string;
}

export function CustomerStatementLedger({ data, currencyPrefix }: CustomerStatementLedgerProps) {
  const { t } = useTranslation(['sales', 'common']);

  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-zinc-950/10 bg-white p-5 text-xs text-zinc-950 dark:border-white/10 dark:bg-zinc-950/60 dark:text-zinc-100">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-zinc-950/10 pb-3 dark:border-white/10">
        <div>
          <h3 className="text-base font-semibold">{data.customer.name}</h3>
          <p className="text-zinc-500 dark:text-zinc-400">{t('statement.account', { account: data.customer.accountNumber })} {data.customer.phone ? `· ${data.customer.phone}` : ''}</p>
        </div>
        <div className="text-end">
          <p className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">{t('statement.closingBalance')}</p>
          <p className="font-mono-num text-base font-bold text-emerald-700 dark:text-emerald-400">
            {formatDisplayCurrency(data.closingBalance, currencyPrefix)}
          </p>
        </div>
      </div>

      {!data.toDate && data.openByUnit.length > 0 && (
        <div className="mt-3 flex shrink-0 flex-wrap gap-1.5">
          {data.openByUnit.map((u) => (
            <Badge key={u.unitId} color="zinc" className="font-mono-num text-[11px]">
              {u.unitName}: {formatDisplayCurrency(u.remaining, currencyPrefix)}
            </Badge>
          ))}
        </div>
      )}

      <TableContainer stickyHeader className="mt-4 rounded-lg border-zinc-950/10 dark:border-white/10">
        <table className="w-full border-collapse text-start">
          <thead>
            <tr className="text-[11px] font-semibold uppercase text-zinc-500 dark:text-zinc-400">
              <th className="whitespace-nowrap px-3 py-2">{t('common:fields.date')}</th>
              <th className="whitespace-nowrap px-3 py-2">{t('statement.voucherNo')}</th>
              <th className="px-3 py-2">{t('statement.details')}</th>
              <th className="whitespace-nowrap px-3 py-2 text-end">{t('common:fields.debit')}</th>
              <th className="whitespace-nowrap px-3 py-2 text-end">{t('common:fields.credit')}</th>
              <th className="whitespace-nowrap px-3 py-2 text-end">{t('common:fields.balance')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            <tr>
              <td className="whitespace-nowrap px-3 py-2 text-zinc-500">—</td>
              <td className="whitespace-nowrap px-3 py-2 text-zinc-400">—</td>
              <td className="px-3 py-2 font-medium text-zinc-600 dark:text-zinc-400">{t('statement.broughtForward')}</td>
              <td className="whitespace-nowrap px-3 py-2 text-end text-zinc-400">—</td>
              <td className="whitespace-nowrap px-3 py-2 text-end text-zinc-400">—</td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end font-semibold"><bdi dir="ltr">{formatCurrency(data.broughtForward, '')}</bdi></td>
            </tr>
            {data.rows.map((r, idx) => (
              <tr key={`${r.voucherNo}-${idx}`} className="align-top">
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-zinc-600 dark:text-zinc-400"><DateText value={r.date} /></td>
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-emerald-700 dark:text-emerald-400">{r.voucherNo}</td>
                <td className="min-w-[240px] px-3 py-2">
                  <p className="font-medium">{r.details}</p>
                  {r.notes && <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">{r.notes}</p>}
                  {r.items && r.items.length > 0 && (
                    <ul className="mt-1 space-y-0.5 border-s-2 border-emerald-500/30 ps-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                      {r.items.map((item, iIdx) => (
                        <li key={`${item.productCode}-${iIdx}`} className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="break-words">{item.productName}</span>
                          <span className="font-mono-num shrink-0 whitespace-nowrap tabular-nums">
                            {item.qty} × <bdi dir="ltr">{formatCurrency(item.unitPrice, '')}</bdi> = <bdi dir="ltr">{formatCurrency(item.lineTotal, '')}</bdi>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end">{r.debit > 0 ? <bdi dir="ltr">{formatCurrency(r.debit, '')}</bdi> : ''}</td>
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end">{r.credit > 0 ? <bdi dir="ltr">{formatCurrency(r.credit, '')}</bdi> : ''}</td>
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end font-semibold"><bdi dir="ltr">{formatCurrency(r.balance, '')}</bdi></td>
              </tr>
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 z-10 bg-white dark:bg-zinc-900">
            <tr className="border-t-2 border-zinc-950/20 font-bold dark:border-white/20">
              <td colSpan={3} className="px-3 py-2.5">{t('statement.periodTotals')}</td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatCurrency(data.totalDebit, '')}</bdi></td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2.5 text-end"><bdi dir="ltr">{formatCurrency(data.totalCredit, '')}</bdi></td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2.5 text-end">{formatDisplayCurrency(data.closingBalance, currencyPrefix)}</td>
            </tr>
          </tfoot>
        </table>
      </TableContainer>
    </div>
  );
}
