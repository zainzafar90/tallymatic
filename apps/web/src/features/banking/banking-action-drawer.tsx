import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useBankingMutations } from './banking.queries';
import type { BankingOverviewDto } from './banking.types';

export type BankingDrawerMode = 'pdc' | 'transfer' | 'expense' | 'contra';

export interface BankingActionDrawerProps {
  isOpen: boolean;
  mode: BankingDrawerMode;
  data: BankingOverviewDto;
  onClose: () => void;
}

const TITLES: Record<BankingDrawerMode, string> = {
  pdc: 'Record Post-Dated Cheque (Off-Ledger)',
  transfer: 'Inter-Bank / Cashbox Transfer (TRI)',
  expense: 'Record Operating Expense (EP)',
  contra: 'AR ↔ AP Contra Offset (CN)',
};

export function BankingActionDrawer({ isOpen, mode, data, onClose }: BankingActionDrawerProps) {
  const [direction, setDirection] = useState<'PDCR' | 'PDCP'>('PDCR');
  const [customerId, setCustomerId] = useState(data.customers[0]?.id ?? '');
  const [supplierId, setSupplierId] = useState(data.suppliers[0]?.id ?? '');
  const [fromCode, setFromCode] = useState(data.bankAccounts[0]?.code ?? '');
  const [toCode, setToCode] = useState(data.bankAccounts[1]?.code ?? data.bankAccounts[0]?.code ?? '');
  const [offsetCode, setOffsetCode] = useState(
    data.expenseAccounts.find((a) => a.category === 'expense')?.code ?? data.expenseAccounts[0]?.code ?? ''
  );
  const [amount, setAmount] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [issuingBank, setIssuingBank] = useState('Meezan Bank');
  const [depositDate, setDepositDate] = useState(data.today);
  const [memo, setMemo] = useState('');

  const mutations = useBankingMutations();
  const isBusy =
    mutations.createPdc.isPending ||
    mutations.transfer.isPending ||
    mutations.voucher.isPending ||
    mutations.contra.isPending;

  const bankOptions = data.bankAccounts.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }));
  const customerOptions = data.customers.map((c) => ({ value: c.id, label: c.name }));
  const supplierOptions = data.suppliers.map((s) => ({ value: s.id, label: s.name }));
  const expenseOptions = data.expenseAccounts
    .filter((a) => a.category === 'expense')
    .map((a) => ({ value: a.code, label: `${a.code} · ${a.name}` }));

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      if (mode === 'pdc') {
        const res = await mutations.createPdc.mutateAsync({
          direction,
          partyId: direction === 'PDCR' ? customerId : supplierId,
          bankAccountCode: fromCode,
          issuingBankName: issuingBank,
          chequeNumber,
          chequeDate: data.today,
          depositDate,
          amountMajor: amount,
        });

        toast.success(`Logged off-ledger PDC ${res.pdc.chequeNumber}`);
      } else if (mode === 'transfer') {
        const res = await mutations.transfer.mutateAsync({
          transferDate: data.today,
          fromAccountCode: fromCode,
          toAccountCode: toCode,
          amountMajor: amount,
          memo: memo || undefined,
        });

        toast.success(`Posted Transfer ${res.transfer.voucherNo}`);
      } else if (mode === 'expense') {
        const res = await mutations.voucher.mutateAsync({
          docType: 'EP',
          voucherDate: data.today,
          bankAccountCode: fromCode,
          offsetAccountCode: offsetCode,
          amountMajor: amount,
          memo: memo || 'Operating expense',
        });

        toast.success(`Posted Expense ${res.voucher.voucherNo}`);
      } else {
        const res = await mutations.contra.mutateAsync({
          contraDate: data.today,
          customerId,
          supplierId,
          amountMajor: amount,
          memo: memo || undefined,
        });

        toast.success(`Posted Contra ${res.contra.voucherNo}`);
      }

      setAmount('');
      setChequeNumber('');
      setMemo('');
      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog isOpen={isOpen} title={TITLES[mode]} size="md" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {mode === 'pdc' && (
          <>
            <Select
              label="Cheque Type"
              value={direction}
              options={[
                { value: 'PDCR', label: 'Customer Cheque (PDCR)' },
                { value: 'PDCP', label: 'Supplier Cheque (PDCP)' },
              ]}
              onChange={(v) => setDirection(v as 'PDCR' | 'PDCP')}
            />
            {direction === 'PDCR' ? (
              <Select label="Customer" value={customerId} options={customerOptions} onChange={setCustomerId} />
            ) : (
              <Select label="Supplier" value={supplierId} options={supplierOptions} onChange={setSupplierId} />
            )}
            <div className="grid grid-cols-2 gap-3">
              <Input id="pdc-no" label="Cheque #" value={chequeNumber} onChange={(e) => setChequeNumber(e.target.value)} isMono required />
              <Input id="pdc-bank" label="Issuing Bank" value={issuingBank} onChange={(e) => setIssuingBank(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input id="pdc-date" type="date" label="Deposit Date" value={depositDate} onChange={(e) => setDepositDate(e.target.value)} required />
              <Select label="Deposit Account" value={fromCode} options={bankOptions} onChange={setFromCode} />
            </div>
          </>
        )}

        {mode === 'transfer' && (
          <>
            <Select label="From Account" value={fromCode} options={bankOptions} onChange={setFromCode} />
            <Select label="To Account" value={toCode} options={bankOptions} onChange={setToCode} />
          </>
        )}

        {mode === 'expense' && (
          <>
            <Select label="Pay From Cash / Bank" value={fromCode} options={bankOptions} onChange={setFromCode} />
            <Select label="Expense Nominal" value={offsetCode} options={expenseOptions} onChange={setOffsetCode} />
          </>
        )}

        {mode === 'contra' && (
          <>
            <Select label="Customer (Credit Debtors)" value={customerId} options={customerOptions} onChange={setCustomerId} />
            <Select label="Supplier (Debit Creditors)" value={supplierId} options={supplierOptions} onChange={setSupplierId} />
          </>
        )}

        <Input id="bank-amt" label="Amount (PKR)" value={amount} onChange={(e) => setAmount(e.target.value)} isMono required />

        {mode !== 'pdc' && (
          <Input id="bank-memo" label="Memo / Description" value={memo} onChange={(e) => setMemo(e.target.value)} required={mode === 'expense'} />
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={isBusy}>
            {isBusy ? 'Posting...' : 'Confirm'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
