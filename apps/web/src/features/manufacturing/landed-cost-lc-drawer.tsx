import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { LandedCostDrawer } from './landed-cost-drawer';
import type { ManufacturingOverviewDto } from './manufacturing.api';
import { useManufacturingMutations } from './manufacturing.queries';

export type ImportDrawerKind = 'landed' | 'lc';

export function LandedCostLcDrawer({
  kind,
  data,
  onClose,
}: {
  kind: ImportDrawerKind | null;
  data: ManufacturingOverviewDto;
  onClose: () => void;
}) {
  const { t } = useTranslation(['manufacturing', 'common']);
  const [shipmentRef, setShipmentRef] = useState('');
  const [lcNumber, setLcNumber] = useState('');
  const [supplierId, setSupplierId] = useState(data.suppliers[0]?.id ?? '');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [amountMajor, setAmountMajor] = useState('');
  const [exchangeRate, setExchangeRate] = useState('');
  const [marginMajor, setMarginMajor] = useState('0');
  const defaultMaturity = new Date(Date.parse(`${data.today}T00:00:00Z`) + 90 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const [maturityDate, setMaturityDate] = useState(defaultMaturity);
  const { openLc } = useManufacturingMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      const res = await openLc.mutateAsync({
        lcNumber,
        supplierId: supplierId || data.suppliers[0]?.id,
        currencyCode,
        amountMajor,
        exchangeRate: exchangeRate.trim(),
        marginDepositMajor: marginMajor || '0',
        shipmentRef: shipmentRef.trim() || undefined,
        openDate: data.today,
        maturityDate,
      });

      toast.success(t('landed.toast.lcOpened', { lcNumber: res.lc.lcNumber }));
      setLcNumber('');
      setAmountMajor('');

      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <>
      <LandedCostDrawer isOpen={kind === 'landed'} data={data} onClose={onClose} />
      <SheetDialog isOpen={kind === 'lc'} onClose={onClose} title={t('landed.titleLc')} subtitle={t('landed.subtitleLc')}>
        <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('landed.lcNumber')} value={lcNumber} onChange={(e) => setLcNumber(e.target.value)} required />
            <Select
              searchable
              label={t('landed.foreignSupplier')}
              placeholder={t('landed.supplierPlaceholder')}
              value={supplierId || data.suppliers[0]?.id || ''}
              onChange={setSupplierId}
              options={data.suppliers.map((s) => ({ value: s.id, label: s.name }))}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Input label={t('landed.currency')} value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())} required />
            <Input label={t('landed.lcAmount')} placeholder="10000.00" isMono value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} required />
            <Input label={t('landed.spotRate')} placeholder="278.50" isMono value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} required />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Input label={t('landed.marginDeposit')} isMono value={marginMajor} onChange={(e) => setMarginMajor(e.target.value)} />
            <Input label="Shipment Ref" value={shipmentRef} onChange={(e) => setShipmentRef(e.target.value)} />
            <Input label={t('landed.maturityDate')} type="date" value={maturityDate} onChange={(e) => setMaturityDate(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
            <Button type="submit" variant="primary" disabled={openLc.isPending}>{t('landed.openLc')}</Button>
          </div>
        </form>
      </SheetDialog>
    </>
  );
}
