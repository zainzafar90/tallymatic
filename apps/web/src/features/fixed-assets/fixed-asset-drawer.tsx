import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { FixedAssetsOverviewDto } from './fixed-assets.api';
import { useFixedAssetsMutations } from './fixed-assets.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export type FixedAssetDrawerKind = 'register' | 'depreciation';

export function FixedAssetDrawer({
  kind,
  data,
  onClose,
}: {
  kind: FixedAssetDrawerKind | null;
  data: FixedAssetsOverviewDto;
  onClose: () => void;
}) {
  const { t } = useTranslation(['fixed-assets', 'common']);
  const [assetCode, setAssetCode] = useState('FA-EQP-01');
  const [name, setName] = useState('Laser Reballing Workstation');
  const [costMajor, setCostMajor] = useState('250000');
  const [salvageMajor, setSalvageMajor] = useState('10000');
  const [lifeMonths, setLifeMonths] = useState('48');
  const [method, setMethod] = useState('slm');
  const [wdvRatePct, setWdvRatePct] = useState('20');
  const [fundingCode, setFundingCode] = useState(data.bankAccounts[0]?.code ?? '230902');
  const [periodYm, setPeriodYm] = useState(data.currentPeriodYm);
  const { register, runDepreciation } = useFixedAssetsMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'register') {
        await register.mutateAsync({
          assetCode,
          name,
          acquisitionDate: data.today,
          costMajor,
          salvageMajor,
          usefulLifeMonths: Number(lifeMonths),
          depreciationMethod: method,
          wdvRatePct: method === 'wdv' ? Number(wdvRatePct) : 0,
          fundingAccountCode: fundingCode,
          capitalizeInLedger: true,
        });
        toast.success(t('drawer.toast.registered', { assetCode }));
      } else if (kind === 'depreciation') {
        const res = await runDepreciation.mutateAsync({ periodYm, runDate: data.today });

        toast.success(t('drawer.toast.depreciationPosted', { count: res.processedCount, period: periodYm }));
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
      title={kind === 'register' ? t('drawer.titles.register') : t('drawer.titles.depreciation')}
      subtitle={t('drawer.subtitle')}
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'register' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('drawer.assetCode')} value={assetCode} onChange={(e) => setAssetCode(e.target.value)} required />
              <Input label={t('drawer.assetName')} value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Input label={t('drawer.cost')} isMono value={costMajor} onChange={(e) => setCostMajor(e.target.value)} required />
              <Input label={t('drawer.salvage')} isMono value={salvageMajor} onChange={(e) => setSalvageMajor(e.target.value)} required />
              <Input label={t('drawer.lifeMonths')} type="number" value={lifeMonths} onChange={(e) => setLifeMonths(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select
                label={t('drawer.method')}
                value={method}
                onChange={setMethod}
                options={[
                  { value: 'slm', label: t('drawer.methods.slm') },
                  { value: 'wdv', label: t('drawer.methods.wdv') },
                ]}
              />
              {method === 'wdv' ? (
                <Input label={t('drawer.annualWdv')} type="number" value={wdvRatePct} onChange={(e) => setWdvRatePct(e.target.value)} required />
              ) : (
                <Select
                  label={t('drawer.fundingAccount')}
                  value={fundingCode}
                  onChange={setFundingCode}
                  options={data.bankAccounts.map((b) => ({ value: b.code, label: `${b.code} ${b.name}` }))}
                />
              )}
            </div>
          </>
        ) : (
          <Input label={t('drawer.period')} isMono value={periodYm} onChange={(e) => setPeriodYm(e.target.value)} required />
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={register.isPending || runDepreciation.isPending}>
            {kind === 'register' ? t('drawer.capitalize') : t('drawer.postRun')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
