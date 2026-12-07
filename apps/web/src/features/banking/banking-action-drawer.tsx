import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useBankingMutations } from './banking.queries';
import type { BankingOverviewDto } from './banking.types';

export type BankingDrawerMode = 'pdc' | 'transfer' | 'expense' | 'receipt' | 'contra';

export interface BankingActionDrawerProps {
  isOpen: boolean;
  mode: BankingDrawerMode;
  data: BankingOverviewDto;
  onClose: () => void;
}

const TITLES: Record<BankingDrawerMode, string> = {
  pdc: 'Add Post-Dated Cheque',
  transfer: 'Transfer Between Bank & Cash',
  expense: 'Record Business Expense',
  receipt: 'Record Other Receipt',
  contra: 'Customer–Supplier Offset (Contra)',
};

export function BankingActionDrawer({ isOpen, mode, data, onClose }: BankingActionDrawerProps) {
  const [direction, setDirection] = useState<'PDCR' | 'PDCP'>('PDCR');
  const [customerId, setCustomerId] = useState(data.customers[0]?.id ?? '');
  const [supplierId, setSupplierId] = useState(data.suppliers[0]?.id ?? '');
  const [fromCode, setFromCode] = useState(data.bankAccounts[0]?.code ?? '');
  const [toCode, setToCode] = useState(data.bankAccounts[1]?.code ?? data.bankAccounts[0]?.code ?? '');
  const [offsetCode, setOffsetCode] = useState('');
  const [amount, setAmount] = useState('');
  const [entryDate, setEntryDate] = useState(data.today);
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

  const targetCategory = mode === 'receipt' ? 'income' : 'expense';
  const offsetOptions = data.expenseAccounts
    .filter((a) => a.category === targetCategory)
    .map((a) => ({ value: a.code, label: `${a.name} (${a.code})` }));

  useEffect(() => {
    const firstMatch = data.expenseAccounts.find((a) => a.category === targetCategory)?.code ?? '';

    setOffsetCode(firstMatch);
    setEntryDate(data.today);
    setDepositDate(data.today);
  }, [mode, data.expenseAccounts, data.today, targetCategory]);

  const bankOptions = data.bankAccounts.map((b) => ({ value: b.code, label: `${b.name} (${b.code})` }));
  const customerOptions = data.customers.map((c) => ({ value: c.id, label: c.name }));
  const supplierOptions = data.suppliers.map((s) => ({ value: s.id, label: s.name }));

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
          chequeDate: entryDate,
          depositDate,
          amountMajor: amount,
        });

        toast.success(`Saved post-dated cheque ${res.pdc.chequeNumber}`);
      } else if (mode === 'transfer') {
        const res = await mutations.transfer.mutateAsync({
          transferDate: entryDate,
          fromAccountCode: fromCode,
          toAccountCode: toCode,
          amountMajor: amount,
          memo: memo || undefined,
        });

        toast.success(`Transfer saved (${res.transfer.voucherNo})`);
      } else if (mode === 'expense' || mode === 'receipt') {
        const res = await mutations.voucher.mutateAsync({
          docType: mode === 'receipt' ? 'ER' : 'EP',
          voucherDate: entryDate,
          bankAccountCode: fromCode,
          offsetAccountCode: offsetCode,
          amountMajor: amount,
          memo: memo || (mode === 'receipt' ? 'Other receipt' : 'Business expense'),
        });

        toast.success(`${mode === 'receipt' ? 'Receipt' : 'Expense'} saved (${res.voucher.voucherNo})`);
      } else {
        const res = await mutations.contra.mutateAsync({
          contraDate: entryDate,
          customerId,
          supplierId,
          amountMajor: amount,
          memo: memo || undefined,
        });

        toast.success(`Party offset saved (${res.contra.voucherNo})`);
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
        <Input
          id="bank-entry-date"
          type="date"
          label={mode === 'pdc' ? 'Cheque Date' : 'Date'}
          value={entryDate}
          onChange={(e) => setEntryDate(e.target.value)}
          required
        />

        {mode === 'pdc' && (
          <>
            <Select
              label="Cheque Direction"
              value={direction}
              options={[
                { value: 'PDCR', label: 'Cheque Received from Customer' },
                { value: 'PDCP', label: 'Cheque Given to Supplier' },
              ]}
              onChange={(v) => setDirection(v as 'PDCR' | 'PDCP')}
            />
            {direction === 'PDCR' ? (
              <Select searchable label="Customer" placeholder="Search customer..." value={customerId} options={customerOptions} onChange={setCustomerId} />
            ) : (
              <Select searchable label="Supplier" placeholder="Search supplier..." value={supplierId} options={supplierOptions} onChange={setSupplierId} />
            )}
            <div className="grid grid-cols-2 gap-3">
              <Input id="pdc-no" label="Cheque Number" value={chequeNumber} onChange={(e) => setChequeNumber(e.target.value)} isMono required />
              <Input id="pdc-bank" label="Issuing Bank" value={issuingBank} onChange={(e) => setIssuingBank(e.target.value)} required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input id="pdc-date" type="date" label="Deposit / Due Date" value={depositDate} onChange={(e) => setDepositDate(e.target.value)} required />
              <Select label="Bank Account" value={fromCode} options={bankOptions} onChange={setFromCode} />
            </div>
          </>
        )}

        {mode === 'transfer' && (
          <>
            <Select label="Transfer From" value={fromCode} options={bankOptions} onChange={setFromCode} />
            <Select label="Transfer To" value={toCode} options={bankOptions} onChange={setToCode} />
          </>
        )}

        {(mode === 'expense' || mode === 'receipt') && (
          <>
            <Select
              label={mode === 'receipt' ? 'Deposit Into Cash / Bank' : 'Pay From Cash / Bank'}
              value={fromCode}
              options={bankOptions}
              onChange={setFromCode}
            />
            <Select
              searchable
              label={mode === 'receipt' ? 'Income Category' : 'Expense Category'}
              placeholder="Search account..."
              value={offsetCode}
              options={offsetOptions}
              onChange={setOffsetCode}
            />
          </>
        )}

        {mode === 'contra' && (
          <>
            <Select searchable label="Customer (Reduce Receivable)" placeholder="Search customer..." value={customerId} options={customerOptions} onChange={setCustomerId} />
            <Select searchable label="Supplier (Reduce Payable)" placeholder="Search supplier..." value={supplierId} options={supplierOptions} onChange={setSupplierId} />
          </>
        )}

        <Input id="bank-amt" label="Amount (PKR)" value={amount} onChange={(e) => setAmount(e.target.value)} isMono required />

        {mode !== 'pdc' && (
          <Input
            id="bank-memo"
            label="Notes / Description"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            required={mode === 'expense' || mode === 'receipt'}
          />
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={isBusy}>
            {isBusy ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
