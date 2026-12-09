import { useTranslation } from 'react-i18next';
import { formatCurrency } from '../../../app/format-currency';
import { useInvoiceLineContext, type InvoiceLineContextDto } from './invoice-line-context.queries';

export function formatStockByLocation(rows: InvoiceLineContextDto['stockByLocation']): string {
  return rows.map((r) => `${r.name} ${r.qty}`).join(' · ');
}

export interface InvoiceLineContextViewProps {
  context: InvoiceLineContextDto | undefined;
  onUseLastRate: (rate: string) => void;
}

export function InvoiceLineContextView({ context, onUseLastRate }: InvoiceLineContextViewProps) {
  const { t } = useTranslation('sales');

  if (!context) {
    return null;
  }

  const last = context.lastRate;

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
      {last && (
        <button
          type="button"
          title={t('lineContext.useLastRate')}
          onClick={() => onUseLastRate(String(last.unitPrice))}
          className="cursor-pointer font-medium text-sky-700 hover:underline dark:text-sky-400"
        >
          {t('lineContext.lastRate', { rate: formatCurrency(last.unitPrice, '') })}
        </button>
      )}
      <span className="font-mono-num">
        {context.stockByLocation.length > 0 ? formatStockByLocation(context.stockByLocation) : t('lineContext.noStock')}
      </span>
    </div>
  );
}

export interface InvoiceLineContextProps {
  productId: string;
  customerId: string;
  onUseLastRate: (rate: string) => void;
}

export function InvoiceLineContext({ productId, customerId, onUseLastRate }: InvoiceLineContextProps) {
  const query = useInvoiceLineContext(productId, customerId);

  return <InvoiceLineContextView context={query.data} onUseLastRate={onUseLastRate} />;
}
