import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { FixedAssetsOverviewDto } from './fixed-assets.api';
import { useFixedAssetsMutations } from './fixed-assets.queries';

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
        toast.success(`Registered fixed asset ${assetCode}`);
      } else if (kind === 'depreciation') {
        const res = await runDepreciation.mutateAsync({ periodYm, runDate: data.today });

        toast.success(`Posted ${res.processedCount} depreciation voucher(s) for ${periodYm}`);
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
      title={kind === 'register' ? 'Register Fixed Asset' : 'Run Monthly Depreciation (DEP)'}
      subtitle="SLM & WDV integer schedules with strict salvage floor"
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'register' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Asset Code" value={assetCode} onChange={(e) => setAssetCode(e.target.value)} required />
              <Input label="Asset Name" value={name} onChange={(e) => setName(e.target.value)} required />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <Input label="Cost (PKR)" isMono value={costMajor} onChange={(e) => setCostMajor(e.target.value)} required />
              <Input label="Salvage (PKR)" isMono value={salvageMajor} onChange={(e) => setSalvageMajor(e.target.value)} required />
              <Input label="Life (Months)" type="number" value={lifeMonths} onChange={(e) => setLifeMonths(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Method"
                value={method}
                onChange={setMethod}
                options={[
                  { value: 'slm', label: 'Straight-Line (SLM)' },
                  { value: 'wdv', label: 'Written-Down Value (WDV)' },
                ]}
              />
              {method === 'wdv' ? (
                <Input label="Annual WDV %" type="number" value={wdvRatePct} onChange={(e) => setWdvRatePct(e.target.value)} required />
              ) : (
                <Select
                  label="Funding Account"
                  value={fundingCode}
                  onChange={setFundingCode}
                  options={data.bankAccounts.map((b) => ({ value: b.code, label: `${b.code} ${b.name}` }))}
                />
              )}
            </div>
          </>
        ) : (
          <Input label="Depreciation Period (YYYY-MM)" isMono value={periodYm} onChange={(e) => setPeriodYm(e.target.value)} required />
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={register.isPending || runDepreciation.isPending}>
            {kind === 'register' ? 'Capitalize Asset' : 'Post DEP Run'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
