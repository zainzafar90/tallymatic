import { useState } from 'react';
import { formatStatementLine, type ReturnTarget } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { DateText } from '../../components/ui/date-text';
import { TableContainer } from '../../components/ui/table-container';
import { QuickReturnDrawer } from './quick-return/quick-return-drawer';
import type { CustomerStatementResponse } from './sales-activity.api';

export interface CustomerStatementLedgerProps {
  data: CustomerStatementResponse;
  currencyPrefix: string;
}

export function CustomerStatementLedger({ data, currencyPrefix }: CustomerStatementLedgerProps) {
  const { t } = useTranslation(['sales', 'common']);
  const [target, setTarget] = useState<ReturnTarget | null>(null);
  const labels = {
    discount: t('statement.itemDiscount'),
    tax: t('statement.itemTax'),
    invoiceCredit: t('statement.invoiceCredit'),
    quantity: t('statement.itemQty'),
    net: t('statement.itemNet'),
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-col rounded-xl border border-zinc-950/10 bg-white p-3 text-base max-lg:shrink-0 sm:p-5 sm:text-xs lg:flex-1 text-zinc-950 dark:border-white/10 dark:bg-zinc-950/60 dark:text-zinc-100">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-zinc-950/10 pb-3 dark:border-white/10">
        <div>
          <h3 className="wrap-anywhere text-base font-semibold">{data.customer.name}</h3>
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
        <div className="mt-3 flex shrink-0 flex-wrap items-center gap-1.5">
          <span className="font-medium">{t('statement.currentOpenByUnit')}</span>
          {data.openByUnit.map((u) => (
            <Badge key={u.unitId} color="zinc" className="font-mono-num text-[11px]">
              {u.unitName}: {formatDisplayCurrency(u.remaining, currencyPrefix)}
            </Badge>
          ))}
        </div>
      )}

      <TableContainer stickyHeader className="mt-4 rounded-lg max-lg:flex-none border-zinc-950/10 dark:border-white/10">
        <table className="w-full border-collapse text-start max-lg:block max-lg:wrap-anywhere max-lg:[&_td]:whitespace-normal max-lg:[&_td]:py-1 max-lg:[&_tr]:grid max-lg:[&_tr]:grid-cols-2 max-lg:[&_tr]:py-3">
          <thead className="max-lg:sr-only">
            <tr className="text-[11px] font-semibold uppercase text-zinc-500 dark:text-zinc-400">
              <th className="whitespace-nowrap px-3 py-2">{t('common:fields.date')}</th>
              <th className="whitespace-nowrap px-3 py-2">{t('statement.voucherNo')}</th>
              <th className="whitespace-nowrap px-3 py-2">{t('statement.details')}</th>
              <th className="whitespace-nowrap px-3 py-2 text-end">{t('common:fields.debit')}</th>
              <th className="whitespace-nowrap px-3 py-2 text-end">{t('common:fields.credit')}</th>
              <th className="whitespace-nowrap px-3 py-2 text-end">{t('common:fields.balance')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 max-lg:block dark:divide-white/5">
            <tr>
              <td className="whitespace-nowrap px-3 py-2 max-lg:hidden text-zinc-500">—</td>
              <td className="whitespace-nowrap px-3 py-2 max-lg:hidden text-zinc-400">—</td>
              <td className="px-3 py-2 font-medium text-zinc-600 dark:text-zinc-400">{t('statement.broughtForward')}</td>
              <td className="whitespace-nowrap px-3 py-2 text-end text-zinc-400 max-lg:hidden">—</td>
              <td className="whitespace-nowrap px-3 py-2 text-end text-zinc-400 max-lg:hidden">—</td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end font-semibold"><bdi dir="ltr">{formatCurrency(data.broughtForward, '')}</bdi></td>
            </tr>
            {data.rows.map((r, idx) => (
              <tr key={`${r.voucherNo}-${idx}`} className="align-top">
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-zinc-600 dark:text-zinc-400"><DateText value={r.date} /></td>
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-emerald-700 max-lg:text-end dark:text-emerald-400">{r.voucherNo}</td>
                <td className="col-span-2 min-w-0 px-3 py-2 lg:min-w-[240px]">
                  <p className="font-medium">{r.details}</p>
                  {r.notes && <p className="mt-0.5 text-base sm:text-[11px] text-zinc-500 dark:text-zinc-400">{r.notes}</p>}
                  {r.items && r.items.length > 0 && (
                    <ul className="mt-1 space-y-0.5 border-s-2 border-emerald-500/30 ps-2 text-base sm:text-[11px] text-zinc-500 dark:text-zinc-400">
                      {r.items.map((item, iIdx) => (
                        <li key={`${item.productCode}-${iIdx}`} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 max-lg:flex-col max-lg:py-1">
                          <span className="break-words">{item.productName}{item.serialNumber && ' · ' + item.serialNumber}</span>
                          <bdi dir="ltr" className="font-mono-num tabular-nums">
                            {item.kind === 'claim' && (
                              <a
                                href={`/api/sales/invoices/${encodeURIComponent(item.sourceInvoiceId)}/pdf`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-emerald-700 underline dark:text-emerald-400"
                              >
                                {formatStatementLine(item, labels)}
                              </a>
                            )}
                            {item.kind !== 'claim' && (item.lineTotalMinor
                              ? formatStatementLine(item, labels)
                              : `${labels.quantity} ${item.qty} · ${formatCurrency(item.lineTotal, '')}`)}
                          </bdi>
                          {item.kind === 'invoice' && item.returnTarget && (
                            <button
                              type="button"
                              className="cursor-pointer rounded px-1 max-lg:min-h-12 py-1 font-semibold text-emerald-700 underline underline-offset-2 hover:bg-emerald-500/10 dark:text-emerald-400"
                              onClick={() => setTarget(item.returnTarget ?? null)}
                            >
                              {t('quickReturn.fromLine')}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end max-lg:text-start">
                  <span className="font-sans font-normal text-zinc-500 lg:hidden dark:text-zinc-400">{t('common:fields.debit')}</span>
                  <div>{r.debit > 0 ? <bdi dir="ltr">{formatCurrency(r.debit, '')}</bdi> : <span className="lg:hidden">—</span>}</div>
                </td>
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end">
                  <span className="font-sans font-normal text-zinc-500 lg:hidden dark:text-zinc-400">{t('common:fields.credit')}</span>
                  <div>{r.credit > 0 ? <bdi dir="ltr">{formatCurrency(r.credit, '')}</bdi> : <span className="lg:hidden">—</span>}</div>
                </td>
                <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end font-semibold max-lg:col-span-2 max-lg:flex max-lg:justify-between max-lg:gap-2">
                  <span className="font-sans font-normal text-zinc-500 lg:hidden dark:text-zinc-400">{t('common:fields.balance')}</span>
                  <div><bdi dir="ltr">{formatCurrency(r.balance, '')}</bdi></div>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bottom-0 z-10 bg-white max-lg:block lg:sticky dark:bg-zinc-900">
            <tr className="border-t-2 border-zinc-950/20 font-bold dark:border-white/20">
              <td colSpan={3} className="col-span-2 px-3 py-2.5">{t('statement.periodTotals')}</td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2.5 text-end">
                <span className="font-sans font-normal text-zinc-500 lg:hidden dark:text-zinc-400">{t('common:fields.debit')}</span>
                <div><bdi dir="ltr">{formatCurrency(data.totalDebit, '')}</bdi></div>
              </td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2.5 text-end">
                <span className="font-sans font-normal text-zinc-500 lg:hidden dark:text-zinc-400">{t('common:fields.credit')}</span>
                <div><bdi dir="ltr">{formatCurrency(data.totalCredit, '')}</bdi></div>
              </td>
              <td className="font-mono-num whitespace-nowrap px-3 py-2.5 text-end max-lg:col-span-2 max-lg:flex max-lg:justify-between max-lg:gap-2">
                <span className="font-sans font-normal text-zinc-500 lg:hidden dark:text-zinc-400">{t('common:fields.balance')}</span>
                <div>{formatDisplayCurrency(data.closingBalance, currencyPrefix)}</div>
              </td>
            </tr>
          </tfoot>
        </table>
      </TableContainer>
      {target && (
        <QuickReturnDrawer
          isOpen initialCustomerId={data.customer.id} initialInvoiceId={target.invoiceId}
          initialLineId={target.lineId} onClose={() => setTarget(null)}
        />
      )}
    </div>
  );
}
