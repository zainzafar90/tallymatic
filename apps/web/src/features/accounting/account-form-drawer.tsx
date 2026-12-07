import { useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { AccountSectionDto } from './accounts.api';
import { useAccountMutations } from './accounts.queries';

export interface EditableAccountSeed {
  id: string;
  code: string;
  name: string;
  sectionId: string;
  isBankOrCash: boolean;
  allowPaymentReceipt: boolean;
  allowOverdraft: boolean;
  bankName: string | null;
  bankAccountNo: string | null;
  iban: string | null;
  isSystemAccount: boolean;
  status: string;
}

export interface AccountFormDrawerProps {
  isOpen: boolean;
  sections: AccountSectionDto[];
  defaultSectionId?: string;
  suggestedCode?: string;
  isBankOnly?: boolean;
  today: string;
  editing?: EditableAccountSeed | null;
  onClose: () => void;
}

export function AccountFormDrawer({
  isOpen,
  sections,
  defaultSectionId,
  suggestedCode = '',
  isBankOnly = false,
  today,
  editing,
  onClose,
}: AccountFormDrawerProps) {
  const isEdit = Boolean(editing);
  const mutations = useAccountMutations();
  const idemKeyRef = useRef(crypto.randomUUID());

  const [code, setCode] = useState(editing?.code ?? suggestedCode);
  const [name, setName] = useState(editing?.name ?? '');
  const [sectionId, setSectionId] = useState(editing?.sectionId ?? defaultSectionId ?? sections[0]?.id ?? '');
  const [isBankOrCash, setIsBankOrCash] = useState(editing?.isBankOrCash ?? isBankOnly);
  const [bankName, setBankName] = useState(editing?.bankName ?? '');
  const [bankAccountNo, setBankAccountNo] = useState(editing?.bankAccountNo ?? '');
  const [iban, setIban] = useState(editing?.iban ?? '');
  const [allowOverdraft, setAllowOverdraft] = useState(editing?.allowOverdraft ?? false);
  const [openingBalance, setOpeningBalance] = useState('');
  const [openingDate, setOpeningDate] = useState(today);
  const [status, setStatus] = useState<'active' | 'inactive'>(editing?.status === 'inactive' ? 'inactive' : 'active');

  const selectedSection = sections.find((s) => s.id === sectionId);
  const isAssetSection = selectedSection?.category === 'asset';
  const showBankFields = isEdit
    ? Boolean(editing?.isBankOrCash)
    : isBankOnly || selectedSection?.code === '2309' || (isAssetSection && isBankOrCash);
  const isBusy = mutations.createAccount.isPending || mutations.updateAccount.isPending;

  function handleSectionChange(nextId: string) {
    setSectionId(nextId);
    const nextSec = sections.find((s) => s.id === nextId);

    if (nextSec?.category !== 'asset') {
      setIsBankOrCash(false);
    }
  }
  const createTitle = isBankOnly ? 'Add Bank / Cash Account' : 'New Chart of Accounts Nominal';
  const drawerTitle = isEdit ? `Edit Account · ${editing?.code}` : createTitle;
  const submitIdleLabel = isEdit ? 'Save Changes' : 'Create Account';
  const submitLabel = isBusy ? 'Saving...' : submitIdleLabel;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (isBusy) {
      return;
    }

    try {
      if (isEdit && editing) {
        await mutations.updateAccount.mutateAsync({
          accountId: editing.id,
          payload: {
            name: name.trim(),
            allowOverdraft: showBankFields ? allowOverdraft : undefined,
            bankName: showBankFields ? (bankName.trim() || null) : undefined,
            bankAccountNo: showBankFields ? (bankAccountNo.trim() || null) : undefined,
            iban: showBankFields ? (iban.trim() || null) : undefined,
            status: editing.isSystemAccount ? undefined : status,
          },
        });
        toast.success(`Updated account ${editing.code}`);
      } else {
        const cleanedOpening = openingBalance.replace(/,/g, '').trim();

        await mutations.createAccount.mutateAsync({
          code: code.trim(),
          name: name.trim(),
          sectionId,
          currencyCode: 'PKR',
          isBankOrCash: showBankFields,
          allowPaymentReceipt: showBankFields,
          allowOverdraft: showBankFields ? allowOverdraft : false,
          bankName: showBankFields && bankName.trim() ? bankName.trim() : undefined,
          bankAccountNo: showBankFields && bankAccountNo.trim() ? bankAccountNo.trim() : undefined,
          iban: showBankFields && iban.trim() ? iban.trim() : undefined,
          openingBalanceMajor: cleanedOpening ? cleanedOpening : undefined,
          openingDate: cleanedOpening ? openingDate : undefined,
          idempotencyKey: idemKeyRef.current,
        });
        idemKeyRef.current = crypto.randomUUID();
        toast.success(`Created account ${code.trim()} · ${name.trim()}`);
      }

      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      onClose={onClose}
      title={drawerTitle}
      subtitle={isEdit ? 'Update account metadata, bank details, or cash overdraft policy.' : 'Creates a double-entry ledger nominal. Optional opening balance posts against General Reserves (310201).'}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label="Account Code" value={code} onChange={(e) => setCode(e.target.value)} disabled={isEdit} placeholder="e.g. 230905" required />
          <Input label="Account Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Meezan Bank Main" required />
        </div>

        {!isEdit && !isBankOnly && (
          <Select
            label="Account Section (Category)"
            value={sectionId}
            options={sections.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}`, description: s.category.toUpperCase() }))}
            onChange={handleSectionChange}
          />
        )}

        {!isEdit && !isBankOnly && selectedSection?.category === 'asset' && selectedSection.code !== '2309' && (
          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
            <input type="checkbox" checked={isBankOrCash} onChange={(e) => setIsBankOrCash(e.target.checked)} className="size-4 accent-emerald-600" />
            <span>Enable as Bank / Cash Payment Account</span>
          </label>
        )}

        {showBankFields && (
          <div className="space-y-3 rounded-lg border border-zinc-950/10 bg-zinc-50 p-3 dark:border-white/10 dark:bg-white/[3%]">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input label="Bank / Institution" value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="Meezan Bank / HBL / JazzCash" />
              <Input label="Account Number" value={bankAccountNo} onChange={(e) => setBankAccountNo(e.target.value)} placeholder="0281-0104455123" />
            </div>
            <Input label="IBAN (Optional)" value={iban} onChange={(e) => setIban(e.target.value)} placeholder="PK36MEZN0002810104455123" />
            <label className="flex cursor-pointer items-center justify-between gap-3 pt-1">
              <div>
                <p className="text-xs font-semibold text-zinc-900 dark:text-white">Allow Overdraft (Negative Balance)</p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Leave off for physical cashboxes to prevent spending cash you do not hold.</p>
              </div>
              <input type="checkbox" checked={allowOverdraft} onChange={(e) => setAllowOverdraft(e.target.checked)} className="size-4 shrink-0 accent-emerald-600" />
            </label>
          </div>
        )}

        {!isEdit && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input label="Opening Balance (PKR, Optional)" inputMode="decimal" value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} placeholder="0.00" />
            <Input label="Opening Date" type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} />
          </div>
        )}

        {isEdit && editing && !editing.isSystemAccount && (
          <Select
            label="Account Status"
            value={status}
            options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive (Requires PKR 0.00 Balance)' }]}
            onChange={(val) => setStatus(val as 'active' | 'inactive')}
          />
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" size="sm" disabled={isBusy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
