import { formatMinor, minorStringToBigInt } from '@tezaccount/shared';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { InvoicePreviewResponse } from '../sales-preview.api';

interface InvoicePriceWarningsProps {
  line?: Pick<InvoicePreviewResponse['lines'][number], 'requiredUnitPriceMinor' | 'belowPurchaseCost'>;
  canViewCost: boolean;
}

export function InvoicePriceWarnings({ line, canViewCost }: InvoicePriceWarningsProps) {
  const { t } = useTranslation('sales');
  const required = line?.requiredUnitPriceMinor;

  if (required !== undefined) {
    const price = formatMinor(minorStringToBigInt(required), '').trim();

    return (
      <p role="alert" className="mt-1 text-[11px] font-medium text-rose-700 dark:text-rose-400">
        {t('lines.requiredPrice', { price })}
      </p>
    );
  }

  if (!canViewCost || !line?.belowPurchaseCost) {
    return null;
  }

  return (
    <p role="status" className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400">
      <AlertTriangle className="size-3 shrink-0" /> {t('lines.belowPurchaseCost')}
    </p>
  );
}
