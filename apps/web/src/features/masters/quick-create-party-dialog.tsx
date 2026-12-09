import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useCreateCustomerMutation, useCreateSupplierMutation } from './masters.queries';

export interface QuickCreatedParty {
  id: string;
  businessName: string;
  accountNumber: string;
  phone: string | null;
  termDays: number;
  creditLimit: number;
  status: string;
}

export interface QuickCreatePartyDialogProps {
  kind: 'customer' | 'supplier';
  open: boolean;
  initialName: string;
  onClose: () => void;
  onCreated: (party: QuickCreatedParty) => void;
}

function PartyForm({ kind, initialName, onClose, onCreated }: Omit<QuickCreatePartyDialogProps, 'open'>) {
  const { t } = useTranslation(['masters', 'common']);
  const createCustomer = useCreateCustomerMutation();
  const createSupplier = useCreateSupplierMutation();
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState('');
  const isPending = createCustomer.isPending || createSupplier.isPending;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();

    const businessName = name.trim();

    if (businessName.length < 2) {
      toast.error(t('masters:quickCreate.nameRequired'));

      return;
    }

    const base = { businessName, phone: phone.trim() || undefined, termDays: 0, isTaxFiler: true };

    try {
      if (kind === 'customer') {
        const res = await createCustomer.mutateAsync({ ...base, defaultDiscountPct: 0 });

        onCreated(res.customer);
      } else {
        const res = await createSupplier.mutateAsync(base);

        onCreated({ ...res.supplier, creditLimit: 0 });
      }

      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 pt-4">
      <Input label={t('masters:quickCreate.name')} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
      <Input label={t('masters:quickCreate.phone')} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>{t('masters:quickCreate.cancel')}</Button>
        <Button type="submit" variant="primary" size="sm" disabled={isPending}>
          {isPending ? t('masters:quickCreate.saving') : t('masters:quickCreate.save')}
        </Button>
      </div>
    </form>
  );
}

export function QuickCreatePartyDialog({ open, ...rest }: QuickCreatePartyDialogProps) {
  const { t } = useTranslation('masters');

  return (
    <SheetDialog
      isOpen={open}
      size="md"
      title={rest.kind === 'customer' ? t('quickCreate.addCustomer') : t('quickCreate.addSupplier')}
      onClose={rest.onClose}
    >
      {open && <PartyForm {...rest} />}
    </SheetDialog>
  );
}
