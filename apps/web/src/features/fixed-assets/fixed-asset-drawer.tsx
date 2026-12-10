import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { FixedAssetsOverviewDto } from './fixed-assets.api';
import { useFixedAssetsMutations } from './fixed-assets.queries';

export type FixedAssetDrawerKind = 'register' | 'depreciation';

const ASSET_CATEGORIES = [
  'Equipment',
  'Vehicles',
  'Machinery',
  'Furniture & Fixtures',
  'Computers & IT',
  'Building & Renovations',
];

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
  const [assetCode, setAssetCode] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Equipment');
  const [branchId, setBranchId] = useState(data.branches?.[0]?.id ?? '');
  const [acquisitionDate, setAcquisitionDate] = useState(data.today);
  const [costMajor, setCostMajor] = useState('');
  const [salvageMajor, setSalvageMajor] = useState('0');
  const [openingAccumDep, setOpeningAccumDep] = useState('');
  const [lifeMonths, setLifeMonths] = useState('60');
  const [method, setMethod] = useState('slm');
  const [startPolicy, setStartPolicy] = useState('full_month');
  const [wdvRatePct, setWdvRatePct] = useState('15');
  const [assetAccountCode, setAssetAccountCode] = useState(data.assetAccounts?.[0]?.code ?? '');
  const [fundingCode, setFundingCode] = useState(data.bankAccounts[0]?.code ?? '');
  const [periodYm, setPeriodYm] = useState(data.currentPeriodYm);
  const { register, runDepreciation } = useFixedAssetsMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'register') {
        await register.mutateAsync({
          assetCode,
          name,
          category,
          branchId: branchId || undefined,
          acquisitionDate,
          costMajor,
          salvageMajor: salvageMajor || '0',
          openingAccumulatedDepMajor: openingAccumDep.trim() ? openingAccumDep.trim() : undefined,
          usefulLifeMonths: Number(lifeMonths),
          depreciationMethod: method,
          depreciationStartPolicy: startPolicy,
          wdvRatePct: method === 'wdv' ? Number(wdvRatePct) : 0,
          assetAccountCode: assetAccountCode || undefined,
          fundingAccountCode: openingAccumDep.trim() ? undefined : (fundingCode || data.bankAccounts[0]?.code || undefined),
          capitalizeInLedger: true,
        });
        toast.success(t('drawer.toast.registered', { assetCode }));
        setAssetCode('');
        setName('');
        setCostMajor('');
        setOpeningAccumDep('');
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
      size="xl"
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'register' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('drawer.assetCode')} placeholder="VEH-001" value={assetCode} onChange={(e) => setAssetCode(e.target.value)} required />
              <Input label={t('drawer.assetName')} placeholder="Delivery Van / Generator" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Select label="Category" value={category} onChange={setCategory} options={ASSET_CATEGORIES.map((c) => ({ value: c, label: c }))} />
              <Input type="date" label="Acquisition Date" value={acquisitionDate} onChange={(e) => setAcquisitionDate(e.target.value)} required />
              {(data.branches?.length ?? 0) > 0 && (
                <Select
                  label="Branch"
                  value={branchId || data.branches?.[0]?.id || ''}
                  onChange={setBranchId}
                  options={(data.branches ?? []).map((b) => ({ value: b.id, label: b.name }))}
                />
              )}
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Input label={t('drawer.cost')} placeholder="1850000" isMono value={costMajor} onChange={(e) => setCostMajor(e.target.value)} required />
              <Input label={t('drawer.salvage')} placeholder="0" isMono value={salvageMajor} onChange={(e) => setSalvageMajor(e.target.value)} required />
              <Input label={t('drawer.lifeMonths')} type="number" value={lifeMonths} onChange={(e) => setLifeMonths(e.target.value)} required />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Select
                label={t('drawer.method')}
                value={method}
                onChange={setMethod}
                options={[
                  { value: 'slm', label: t('drawer.methods.slm') },
                  { value: 'wdv', label: t('drawer.methods.wdv') },
                ]}
              />
              <Select
                label="First Month Policy"
                value={startPolicy}
                onChange={setStartPolicy}
                options={[
                  { value: 'full_month', label: 'Full Month' },
                  { value: 'pro_rata', label: 'Pro-Rata (Days)' },
                ]}
              />
              {method === 'wdv' ? (
                <Input label={t('drawer.annualWdv')} type="number" value={wdvRatePct} onChange={(e) => setWdvRatePct(e.target.value)} required />
              ) : (
                <Input label="Opening Accum. Dep (Migration)" placeholder="0.00" isMono value={openingAccumDep} onChange={(e) => setOpeningAccumDep(e.target.value)} />
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {(data.assetAccounts?.length ?? 0) > 0 && (
                <Select
                  label="Asset Nominal"
                  value={assetAccountCode || data.assetAccounts?.[0]?.code || ''}
                  onChange={setAssetAccountCode}
                  options={(data.assetAccounts ?? []).map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }))}
                />
              )}
              {method === 'wdv' && (
                <Input label="Opening Accum. Dep (Migration)" placeholder="0.00" isMono value={openingAccumDep} onChange={(e) => setOpeningAccumDep(e.target.value)} />
              )}
              {!openingAccumDep.trim() && (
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
          <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={register.isPending || runDepreciation.isPending}>
            {kind === 'register' ? t('drawer.capitalize') : t('drawer.postRun')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
