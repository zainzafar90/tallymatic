import { useState } from 'react';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import { annexPeriodQuery } from './tax.api';
import { useIrisAnnexH1, useIrisAnnexJ } from './tax.queries';

const COPY = {
  period: 'Tax month',
  pickMonth: 'Choose a tax month to load the annex.',
  notRegistered: 'Not registered. Add NTN or STRN in Settings to enable annex export.',
  missingHs: 'MISSING',
};

interface TaxAnnexSectionProps {
  isRegistered: boolean;
}

export function TaxAnnexSection({ isRegistered }: TaxAnnexSectionProps) {
  const { t } = useTranslation(['tax', 'common']);
  const { currencyPrefix } = useLocale();
  const [activeAnnex, setActiveAnnex] = useState<'H1' | 'J'>('H1');
  const [month, setMonth] = useState('');
  const h1Query = useIrisAnnexH1(month);
  const jQuery = useIrisAnnexJ(month);
  const canExport = isRegistered && Boolean(month);
  const exportHref = `/api/tax/iris/annex-${activeAnnex === 'H1' ? 'h1' : 'j'}?${month ? annexPeriodQuery(month) : ''}&format=csv`;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-zinc-950/10 bg-zinc-50 p-0.5 dark:border-white/10 dark:bg-white/5">
          <Button size="xs" variant={activeAnnex === 'H1' ? 'dark' : 'ghost'} onClick={() => setActiveAnnex('H1')}>
            {t('annex.h1Tab')}
          </Button>
          <Button size="xs" variant={activeAnnex === 'J' ? 'dark' : 'ghost'} onClick={() => setActiveAnnex('J')}>
            {t('annex.jTab')}
          </Button>
        </div>
        <label className="flex items-center gap-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">
          {COPY.period}
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="rounded-lg border border-zinc-950/15 bg-white px-2 py-1 text-xs dark:border-white/15 dark:bg-zinc-900"
          />
        </label>
        {canExport ? (
          <a
            href={exportHref}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-950/10 px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-white/15 dark:text-zinc-200 dark:hover:bg-white/5"
          >
            <Download className="size-3.5" />
            <span>{t('annex.export', { annex: activeAnnex })}</span>
          </a>
        ) : (
          <span className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-zinc-950/10 px-3 py-1.5 text-xs font-semibold text-zinc-400" aria-disabled="true">
            <Download className="size-3.5" />
            <span>{t('annex.export', { annex: activeAnnex })}</span>
          </span>
        )}
      </div>

      {!isRegistered && <p className="text-xs text-amber-700 dark:text-amber-300">{COPY.notRegistered}</p>}
      {!month && <p className="text-xs text-zinc-500 dark:text-zinc-400">{COPY.pickMonth}</p>}

      <TableContainer>
        {activeAnnex === 'H1' ? (
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-2.5 text-start">{t('annex.hsCode')}</th>
                <th className="px-3 py-2.5 text-start">{t('common:fields.product')}</th>
                <th className="px-3 py-2.5 text-end">{t('annex.purchased')}</th>
                <th className="px-3 py-2.5 text-end">{t('annex.sold')}</th>
                <th className="px-3 py-2.5 text-end">{t('annex.closing')}</th>
                <th className="px-3 py-2.5 text-end">{t('annex.taxableSales')}</th>
                <th className="px-3 py-2.5 text-end">{t('annex.outputGst')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {(h1Query.data?.rows ?? []).map((row) => (
                <tr key={row.productCode}>
                  <td className="px-3 py-2.5 font-mono-num text-zinc-500">
                    {row.hsCode === 'MISSING' ? <Badge color="amber">{COPY.missingHs}</Badge> : row.hsCode}
                  </td>
                  <td className="px-3 py-2.5 font-medium">{row.productName}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{row.purchasedQty}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{row.soldQty}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{row.closingQty}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDisplayCurrency(row.soldTaxableValue, currencyPrefix)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDisplayCurrency(row.outputSalesTax, currencyPrefix)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
            <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-2.5 text-start">{t('common:fields.supplier')}</th>
                <th className="px-3 py-2.5 text-start">{t('annex.ntn')}</th>
                <th className="px-3 py-2.5 text-start">{t('common:fields.status')}</th>
                <th className="px-3 py-2.5 text-end">{t('annex.bills')}</th>
                <th className="px-3 py-2.5 text-end">{t('annex.taxablePurchases')}</th>
                <th className="px-3 py-2.5 text-end">{t('annex.inputGst')}</th>
                <th className="px-3 py-2.5 text-end">{t('annex.whtWithheld')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {(jQuery.data?.rows ?? []).map((row) => (
                <tr key={row.supplierCode}>
                  <td className="px-3 py-2.5 font-medium">{row.supplierName}</td>
                  <td className="px-3 py-2.5 font-mono-num text-zinc-500">{row.ntn}</td>
                  <td className="px-3 py-2.5"><Badge color={row.filerStatus === 'Filer' ? 'emerald' : 'amber'}>{row.filerStatus === 'Filer' ? t('annex.filer') : t('annex.nonFiler')}</Badge></td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{row.billCount}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDisplayCurrency(row.taxablePurchases, currencyPrefix)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDisplayCurrency(row.inputSalesTax, currencyPrefix)}</td>
                  <td className="px-3 py-2.5 text-end font-mono-num">{formatDisplayCurrency(row.whtWithheld, currencyPrefix)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </TableContainer>
    </div>
  );
}
