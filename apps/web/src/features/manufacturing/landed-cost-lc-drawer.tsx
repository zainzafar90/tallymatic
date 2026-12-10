import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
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
  const [reference, setReference] = useState('');
  const [shipmentRef, setShipmentRef] = useState('');
  const [chargesMajor, setChargesMajor] = useState('');
  const [layerId, setLayerId] = useState(data.eligibleCostLayers[0]?.id ?? '');
  const [method, setMethod] = useState('by_value');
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
  const { postLandedCost, openLc } = useManufacturingMutations();
  const filteredLayers = shipmentRef.trim()
    ? data.eligibleCostLayers.filter((l) => (l.shipmentRef ?? '').toLowerCase().includes(shipmentRef.trim().toLowerCase()))
    : data.eligibleCostLayers;
  const effectiveLayerId = filteredLayers.some((l) => l.id === layerId) ? layerId : (filteredLayers[0]?.id ?? '');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'landed') {
        if (!effectiveLayerId) {
          toast.error('No eligible inventory cost layer matches this shipment filter');

          return;
        }

        const res = await postLandedCost.mutateAsync({
          date: data.today,
          reference,
          shipmentRef: shipmentRef.trim() || undefined,
          allocationMethod: method,
          totalChargesMajor: chargesMajor,
          targetCostLayerIds: [effectiveLayerId],
          exactChargesByLayerMajor: method === 'exact' ? { [effectiveLayerId]: chargesMajor } : undefined,
        });

        toast.success(t('landed.toast.landedPosted', { voucherNo: res.landedCost.voucherNo }));
        setReference('');
        setChargesMajor('');
      } else if (kind === 'lc') {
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
      }

      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'landed' ? t('landed.titleLanded') : t('landed.titleLc')}
      subtitle={kind === 'landed' ? t('landed.subtitleLanded') : t('landed.subtitleLc')}
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'landed' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('landed.reference')} placeholder="GD-2026-001" value={reference} onChange={(e) => setReference(e.target.value)} required />
              <Input label="Shipment Ref (Optional)" placeholder="SHP-2026-01" value={shipmentRef} onChange={(e) => setShipmentRef(e.target.value)} />
            </div>
            <Input label={t('landed.totalCharges')} placeholder="150000.00" isMono value={chargesMajor} onChange={(e) => setChargesMajor(e.target.value)} required />
            <Select
              searchable
              label={t('landed.targetLayer')}
              placeholder={t('landed.targetLayerPlaceholder')}
              value={effectiveLayerId}
              onChange={setLayerId}
              options={filteredLayers.map((l) => ({
                value: l.id,
                label: `${t('landed.layerOption', { product: l.productName, lot: l.lotCode, remaining: l.qtyRemaining, received: l.qtyIn })}${l.shipmentRef ? ` [${l.shipmentRef}]` : ''}`,
              }))}
            />
            <Select
              label={t('landed.basis')}
              value={method}
              onChange={setMethod}
              options={[
                { value: 'by_value', label: t('landed.byValue') },
                { value: 'by_qty', label: t('landed.byQty') },
                { value: 'exact', label: 'Exact Per-Line Duty' },
              ]}
            />
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('landed.lcNumber')} placeholder="LC-2026-001" value={lcNumber} onChange={(e) => setLcNumber(e.target.value)} required />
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
              <Input label="Shipment Ref" placeholder="SHP-2026-01" value={shipmentRef} onChange={(e) => setShipmentRef(e.target.value)} />
              <Input label={t('landed.maturityDate')} type="date" value={maturityDate} onChange={(e) => setMaturityDate(e.target.value)} required />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={postLandedCost.isPending || openLc.isPending || (kind === 'landed' && !effectiveLayerId)}>
            {kind === 'landed' ? t('landed.postLanded') : t('landed.openLc')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
