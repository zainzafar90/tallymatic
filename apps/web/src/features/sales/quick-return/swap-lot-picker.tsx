import { stockLotLabel } from '../stock-lot-label';
import { useTranslation } from 'react-i18next';
import { Select } from '../../../components/ui/select';
import { useMastersSearch } from '../../masters/masters-search.api';
import { apiErrorMessage } from '../../../app/api-error-message';

interface Props {
  productId: string;
  qty: number;
  value: string;
  onChange: (id: string) => void;
}

export function SwapLotPicker({ productId, qty, value, onChange }: Props) {
  const { t } = useTranslation('sales');
  const query = useMastersSearch('products', '', true, 1, { ids: [productId] });
  const product = query.data?.items.find(row => row.id === productId);
  const options = (product?.lots ?? []).filter(lot => lot.qtyRemaining >= qty || lot.id === value);

  return (
    <div className="space-y-1 text-xs">
      <Select label={t('quickReturn.replacementLot')} value={value} onChange={onChange}
        options={[
          { value: '', label: t('quickReturn.autoLot') },
          ...options.map(lot => ({
            value: lot.id, label: stockLotLabel(lot) + ' · ' + t('lines.stockQty', { qty: lot.qtyRemaining }),
          })),
        ]}
      />
      {query.isError && <span role="alert">{apiErrorMessage(query.error)}</span>}
      {!query.isFetching && value && !options.some(lot => lot.id === value && lot.qtyRemaining >= qty) && (
        <span role="alert">{t('quickReturn.lotUnavailable')}</span>
      )}
    </div>
  );
}
