import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { ManufacturingOverviewDto } from './manufacturing.api';
import { useManufacturingMutations } from './manufacturing.queries';
import { apiErrorMessage } from '../../app/api-error-message';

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
  const [reference, setReference] = useState('BL-KHI-2026');
  const [chargesMajor, setChargesMajor] = useState('12000');
  const [layerId, setLayerId] = useState(data.eligibleCostLayers[0]?.id ?? '');
  const [method, setMethod] = useState('by_value');
  const [lcNumber, setLcNumber] = useState('LC-2026-001');
  const [supplierId, setSupplierId] = useState(data.suppliers[0]?.id ?? '');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [amountMajor, setAmountMajor] = useState('5000');
  const [exchangeRate, setExchangeRate] = useState('278.5');
  const [marginMajor, setMarginMajor] = useState('250000');
  const defaultMaturity = new Date(Date.parse(`${data.today}T00:00:00Z`) + 90 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const [maturityDate, setMaturityDate] = useState(defaultMaturity);
  const { postLandedCost, openLc } = useManufacturingMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'landed') {
        const res = await postLandedCost.mutateAsync({
          date: data.today,
          reference,
          allocationMethod: method,
          totalChargesMajor: chargesMajor,
          targetCostLayerIds: [layerId || data.eligibleCostLayers[0]?.id],
        });

        toast.success(t('landed.toast.landedPosted', { voucherNo: res.landedCost.voucherNo }));
      } else if (kind === 'lc') {
        const res = await openLc.mutateAsync({
          lcNumber,
          supplierId: supplierId || data.suppliers[0]?.id,
          currencyCode,
          amountMajor,
          exchangeRate: Number(exchangeRate),
          marginDepositMajor: marginMajor,
          openDate: data.today,
          maturityDate,
        });

        toast.success(t('landed.toast.lcOpened', { lcNumber: res.lc.lcNumber }));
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
              <Input label={t('landed.reference')} value={reference} onChange={(e) => setReference(e.target.value)} required />
              <Input label={t('landed.totalCharges')} isMono value={chargesMajor} onChange={(e) => setChargesMajor(e.target.value)} required />
            </div>
            <Select
              searchable
              label={t('landed.targetLayer')}
              placeholder={t('landed.targetLayerPlaceholder')}
              value={layerId || data.eligibleCostLayers[0]?.id || ''}
              onChange={setLayerId}
              options={data.eligibleCostLayers.map((l) => ({
                value: l.id,
                label: t('landed.layerOption', { product: l.productName, lot: l.lotCode, remaining: l.qtyRemaining, received: l.qtyIn }),
              }))}
            />
            <Select
              label={t('landed.basis')}
              value={method}
              onChange={setMethod}
              options={[
                { value: 'by_value', label: t('landed.byValue') },
                { value: 'by_qty', label: t('landed.byQty') },
              ]}
            />
          </>
        ) : (
          <>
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
              <Input label={t('landed.lcAmount')} isMono value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} required />
              <Input label={t('landed.spotRate')} isMono type="number" step="0.0001" value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('landed.marginDeposit')} isMono value={marginMajor} onChange={(e) => setMarginMajor(e.target.value)} />
              <Input label={t('landed.maturityDate')} type="date" value={maturityDate} onChange={(e) => setMaturityDate(e.target.value)} required />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={postLandedCost.isPending || openLc.isPending}>
            {kind === 'landed' ? t('landed.postLanded') : t('landed.openLc')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
