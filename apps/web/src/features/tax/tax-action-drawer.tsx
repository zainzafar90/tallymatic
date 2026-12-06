import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { TaxOverviewDto } from './tax.api';
import { useTaxMutations } from './tax.queries';

export type TaxActionKind = 'rate' | 'wht_remit';

export interface TaxActionDrawerProps {
  kind: TaxActionKind | null;
  data: TaxOverviewDto;
  onClose: () => void;
}

export function TaxActionDrawer({ kind, data, onClose }: TaxActionDrawerProps) {
  const [taxType, setTaxType] = useState('GST');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [ratePct, setRatePct] = useState('18');
  const [additionalRatePct, setAdditionalRatePct] = useState('4');
  const [regionCode, setRegionCode] = useState('PUNJAB');
  const [bankCode, setBankCode] = useState(data.bankAccounts[0]?.code ?? '230902');
  const [amount, setAmount] = useState(data.summary.whtPayable > 0 ? String(data.summary.whtPayable) : '');
  const [taxPeriod, setTaxPeriod] = useState(data.today.slice(0, 7));
  const [cprNumber, setCprNumber] = useState('');
  const { createRate, remitWht } = useTaxMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      if (kind === 'rate') {
        await createRate.mutateAsync({
          taxType,
          code,
          name,
          ratePct: Number(ratePct),
          additionalRatePct: Number(additionalRatePct || 0),
          appliesToNonFiler: Number(additionalRatePct || 0) > 0,
          regionCode: regionCode || undefined,
        });
        toast.success(`Saved tax rate ${code.toUpperCase()}`);
      } else if (kind === 'wht_remit') {
        const res = await remitWht.mutateAsync({
          paymentDate: data.today,
          bankAccountCode: bankCode,
          amountMajor: amount,
          taxPeriod,
          cprNumber,
        });

        toast.success(`Posted FBR WHT remittance ${res.payment.voucherNo}`);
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
      title={kind === 'rate' ? 'Configure Regional Tax Rate' : 'Remit Withheld WHT to FBR'}
      subtitle="FBR-compliant GST / ADT / FED / WHT schedules"
    >
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        {kind === 'rate' && (
          <>
            <Select
              label="Tax Type"
              value={taxType}
              onChange={setTaxType}
              options={[
                { value: 'GST', label: 'General Sales Tax (GST)' },
                { value: 'ADT', label: 'Additional / Further Tax (ADT)' },
                { value: 'FED', label: 'Federal Excise Duty (FED)' },
                { value: 'WHT', label: 'Withholding Tax (WHT)' },
              ]}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="GST18" required />
              <Input label="Region" value={regionCode} onChange={(e) => setRegionCode(e.target.value)} placeholder="PUNJAB" />
            </div>
            <Input label="Description" value={name} onChange={(e) => setName(e.target.value)} placeholder="Standard Sales Tax 18%" required />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Base Rate %" isMono type="number" step="0.01" value={ratePct} onChange={(e) => setRatePct(e.target.value)} required />
              <Input label="Non-Filer Further %" isMono type="number" step="0.01" value={additionalRatePct} onChange={(e) => setAdditionalRatePct(e.target.value)} />
            </div>
          </>
        )}

        {kind === 'wht_remit' && (
          <>
            <Select
              label="Bank / Cash Account"
              value={bankCode}
              onChange={setBankCode}
              options={data.bankAccounts.map((b) => ({ value: b.code, label: `${b.code} ${b.name}` }))}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input label="Amount (PKR)" isMono value={amount} onChange={(e) => setAmount(e.target.value)} required />
              <Input label="Tax Period" value={taxPeriod} onChange={(e) => setTaxPeriod(e.target.value)} placeholder="2026-12" required />
            </div>
            <Input label="FBR CPR Number" value={cprNumber} onChange={(e) => setCprNumber(e.target.value)} placeholder="IT-20261206-0001" required />
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={createRate.isPending || remitWht.isPending}>
            {kind === 'rate' ? 'Save Tax Rate' : 'Post FBR Remittance'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
