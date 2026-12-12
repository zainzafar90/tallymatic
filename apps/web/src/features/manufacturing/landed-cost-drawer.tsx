import { CURRENCY_BY_CODE, formatMinor, postLandedCostSchema, type PostLandedCostInput } from '@tezaccount/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { EditableLines } from '../../components/ui/editable-lines';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useSessionQuery } from '../auth/auth.queries';
import { createPostingSession } from '../khata/receive-payment-session';
import { checkLayerCharges, newLayer } from './landed-cost-entry';
import type { ManufacturingOverviewDto } from './manufacturing.api';
import { useManufacturingMutations } from './manufacturing.queries';

interface Props {
  isOpen: boolean;
  data: ManufacturingOverviewDto;
  onClose: () => void;
}

export function LandedCostDrawer({ isOpen, data, onClose }: Props) {
  const { t } = useTranslation(['manufacturing', 'common']);
  const currency = useSessionQuery().data?.organization?.baseCurrency;
  const [reference, setReference] = useState('');
  const [shipment, setShipment] = useState('');
  const [charges, setCharges] = useState('');
  const [lcId, setLcId] = useState('');
  const [method, setMethod] = useState('by_value');
  const [lines, setLines] = useState(() => [newLayer()]);
  const [session] = useState(() => createPostingSession<PostLandedCostInput>());
  const [unconfirmed, setUnconfirmed] = useState(false);
  const { postLandedCost } = useManufacturingMutations();
  const { formProps, postButtonProps } = usePostingForm(submit);
  const digits = CURRENCY_BY_CODE.get(currency ?? '')?.minorDigits ?? 2;
  const layers = data.eligibleCostLayers.filter(l => (l.shipmentRef ?? '').toLowerCase().includes(shipment.trim().toLowerCase()));
  const ids = lines.map(line => line.layerId);
  const selected = new Set(ids);
  const available = new Set(layers.map(layer => layer.id));
  const stale = ids.some(id => id && !available.has(id)) || Boolean(lcId && !data.lettersOfCredit.some(lc => lc.id === lcId));
  const exact = method === 'exact';
  const check = checkLayerCharges(charges, exact ? lines.map(line => line.amount) : [], digits);
  const input = postLandedCostSchema.safeParse({
    date: data.today, reference, shipmentRef: shipment.trim() || undefined, allocationMethod: method,
    totalChargesMajor: charges, targetCostLayerIds: ids, lcId: lcId || undefined,
    exactChargesByLayerMajor: exact ? Object.fromEntries(lines.map(line => [line.layerId, line.amount])) : undefined,
  });
  const valid = currency && input.success && !stale && selected.size === ids.length && check && check.expected > 0n && (!exact || check.balanced);
  const locked = postLandedCost.isPending || unconfirmed;

  function close() {
    if (!postLandedCost.isPending) {
      onClose();
    }
  }

  async function submit() {
    if (!input.success || (!valid && !unconfirmed)) {
      return;
    }

    try {
      const result = await session.run(input.data, async (body, key) => {
        const posted = await postLandedCost.mutateAsync({ body, key });

        if (!posted.landedCost?.voucherNo) {
          throw new Error(t('landed.unconfirmed'));
        }

        return posted;
      });

      if (result) {
        toast.success(t('landed.toast.landedPosted', { voucherNo: result.landedCost.voucherNo }));
        setUnconfirmed(false);
        setReference('');
        setShipment('');
        setCharges('');
        setLcId('');
        setLines([newLayer()]);
        onClose();
      }
    } catch (error) {
      setUnconfirmed(session.hasPending());
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog isOpen={isOpen} onClose={close} title={t('landed.titleLanded')} subtitle={t('landed.subtitleLanded')}>
      <form className="space-y-4" {...formProps}>
        <fieldset className="min-w-0 space-y-4" disabled={locked}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label={t('landed.reference')} value={reference} minLength={2} maxLength={64} onChange={e => setReference(e.target.value)} required />
            <Input label={t('landed.shipment')} value={shipment} maxLength={64} onChange={e => setShipment(e.target.value)} />
          </div>
          <Select
            label={t('landed.linkLc')} placeholder={t('common:choices.none')} value={lcId} onChange={setLcId}
            searchable clearable options={data.lettersOfCredit.map(lc => ({
              value: lc.id, label: [lc.lcNumber, lc.supplierName, lc.shipmentRef, lc.status].filter(Boolean).join(' · '),
            }))}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label={t('landed.totalCharges', { currency })} isMono inputMode="decimal" value={charges} onChange={e => setCharges(e.target.value)} required />
            <Select
              label={t('landed.basis')} value={method} onChange={setMethod}
              options={[
                { value: 'by_value', label: t('landed.byValue') },
                { value: 'by_qty', label: t('landed.byQty') },
                { value: 'exact', label: t('landed.exact') },
              ]}
            />
          </div>
          <EditableLines
            lines={lines} onChange={setLines} newLine={newLayer} canAdd={lines.length < layers.length}
            addLabel={t('landed.addLayer')} removeLabel={number => t('landed.removeLayer', { number })}
          >
            {(line, number, change) => (
              <div className={exact ? 'grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]' : undefined}>
                <Select
                  searchable clearable label={t('landed.targetLayer', { number })} placeholder={t('landed.targetLayerPlaceholder')}
                  value={line.layerId} onChange={layerId => change({ layerId, amount: '' })}
                  options={data.eligibleCostLayers.filter(l => l.id === line.layerId || (available.has(l.id) && !selected.has(l.id))).map(l => ({
                    value: l.id, label: t('landed.layerOption', { product: l.productName, lot: l.lotCode, remaining: l.qtyRemaining, received: l.qtyIn }),
                    description: [l.billNumber, l.shipmentRef, l.layerDate].filter(Boolean).join(' · '),
                  }))}
                />
                {exact && (
                  <Input
                    label={t('landed.share', { number, currency })} isMono inputMode="decimal" required
                    value={line.amount} onChange={e => change({ amount: e.target.value })}
                  />
                )}
              </div>
            )}
          </EditableLines>
          {layers.length === 0 && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('landed.noLayers')}</p>}
          {stale && layers.length > 0 && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('landed.stale')}</p>}
          {exact && check && (
            <p role="status" className={check.balanced ? 'text-sm text-emerald-700 dark:text-emerald-300' : 'text-sm text-rose-600 dark:text-rose-400'}>
              {t('landed.assigned', { allocated: formatMinor(check.assigned, currency, digits), total: formatMinor(check.expected, currency, digits) })}
            </p>
          )}
        </fieldset>
        {unconfirmed && <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">{t('landed.unconfirmed')}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" onClick={close} disabled={postLandedCost.isPending}>{t('common:actions.cancel')}</Button>
          <Button size="sm" variant="primary" {...postButtonProps} disabled={postLandedCost.isPending || (!valid && !unconfirmed)}>
            {unconfirmed ? t('common:actions.retry') : t('landed.postLanded')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
