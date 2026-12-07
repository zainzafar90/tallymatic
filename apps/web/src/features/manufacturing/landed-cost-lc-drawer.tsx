import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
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

        toast.success(`Posted Landed Cost ${res.landedCost.voucherNo}`);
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

        toast.success(`Opened LC ${res.lc.lcNumber}`);
      }

      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'landed' ? 'Allocate Landed Costs (LND)' : 'Open Import Letter of Credit (LC)'}
      subtitle={kind === 'landed' ? 'Capitalizes onto on-hand stock + COGS catch-up on sold qty' : 'Tracks margin deposit, FX settlement, and bank charges'}
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'landed' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Bill of Lading / Ref" value={reference} onChange={(e) => setReference(e.target.value)} required />
              <Input label="Total Freight/Customs (PKR)" isMono value={chargesMajor} onChange={(e) => setChargesMajor(e.target.value)} required />
            </div>
            <Select
              searchable
              label="Target Cost Layer"
              placeholder="Search product or lot..."
              value={layerId || data.eligibleCostLayers[0]?.id || ''}
              onChange={setLayerId}
              options={data.eligibleCostLayers.map((l) => ({
                value: l.id,
                label: `${l.productName} · ${l.lotCode} (Rem ${l.qtyRemaining}/${l.qtyIn})`,
              }))}
            />
            <Select
              label="Allocation Basis"
              value={method}
              onChange={setMethod}
              options={[
                { value: 'by_value', label: 'Pro-rata by Layer Value' },
                { value: 'by_qty', label: 'Pro-rata by Quantity' },
              ]}
            />
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="LC Number" value={lcNumber} onChange={(e) => setLcNumber(e.target.value)} required />
              <Select
                searchable
                label="Foreign Supplier"
                placeholder="Search supplier..."
                value={supplierId || data.suppliers[0]?.id || ''}
                onChange={setSupplierId}
                options={data.suppliers.map((s) => ({ value: s.id, label: s.name }))}
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Input label="Currency" value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value.toUpperCase())} required />
              <Input label="LC Amount" isMono value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} required />
              <Input label="Spot Rate" isMono type="number" step="0.0001" value={exchangeRate} onChange={(e) => setExchangeRate(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Margin Deposit (PKR)" isMono value={marginMajor} onChange={(e) => setMarginMajor(e.target.value)} />
              <Input label="Maturity Date" type="date" value={maturityDate} onChange={(e) => setMaturityDate(e.target.value)} required />
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={postLandedCost.isPending || openLc.isPending}>
            {kind === 'landed' ? 'Post LND Voucher' : 'Open LC'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
