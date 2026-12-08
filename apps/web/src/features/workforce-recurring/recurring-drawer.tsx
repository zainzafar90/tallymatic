import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useMastersOverview } from '../masters/masters.queries';
import type { RecurringOverviewDto } from './workforce-recurring.api';
import { useWorkforceRecurringMutations } from './workforce-recurring.queries';
import { apiErrorMessage } from '../../app/api-error-message';

const TEMPLATE_TYPES = ['EP', 'ER', 'SI', 'JN'] as const;
const PATTERNS = ['daily', 'weekly', 'monthly', 'ordinal', 'yearly'] as const;

export function RecurringDrawer({ isOpen, data, onClose }: { isOpen: boolean; data: RecurringOverviewDto; onClose: () => void }) {
  const { t } = useTranslation(['workforce', 'common']);
  const mastersQuery = useMastersOverview();
  const [templateType, setTemplateType] = useState<'EP' | 'ER' | 'SI' | 'JN'>('EP');
  const [name, setName] = useState('Monthly Shop Rent');
  const [pattern, setPattern] = useState('monthly');
  const [nextRunDate, setNextRunDate] = useState(data.today);
  const [amountMajor, setAmountMajor] = useState('45000');
  const [offsetCode, setOffsetCode] = useState(data.expenseAccounts[0]?.code ?? '710101');
  const [bankCode, setBankCode] = useState(data.bankAccounts[0]?.code ?? '230902');
  const [customerId, setCustomerId] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [processAsDraft, setProcessAsDraft] = useState('false');
  const { createTemplate } = useWorkforceRecurringMutations();

  const customers = mastersQuery.data?.customers ?? [];
  const products = mastersQuery.data?.products ?? [];
  const activeCustomerId = customerId || customers[0]?.id || '';
  const activeProductId = productId || products[0]?.id || '';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      const payload =
        templateType === 'SI'
          ? { memo: name, customerId: activeCustomerId, invoiceLines: [{ productId: activeProductId, qty: Number(qty) || 1, taxRatePct: 0 }] }
          : { memo: name, offsetAccountCode: offsetCode, bankAccountCode: bankCode, amountMajor };

      await createTemplate.mutateAsync({
        templateType,
        name,
        processAsDraft: templateType === 'SI' ? false : processAsDraft === 'true',
        pattern,
        intervalCount: 1,
        nextRunDate,
        payload,
      });
      toast.success(t('recurringDrawer.toast.scheduled', { name }));
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} title={t('recurringDrawer.title')} subtitle={t('recurringDrawer.subtitle')}>
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
        <Select label={t('recurringDrawer.transactionType')} value={templateType} onChange={(v) => setTemplateType(v as 'EP' | 'ER' | 'SI' | 'JN')} options={TEMPLATE_TYPES.map((type) => ({ value: type, label: t(`templateTypesLong.${type}`) }))} />
        <Input label={t('recurringDrawer.templateName')} value={name} onChange={(e) => setName(e.target.value)} required />
        <div className="grid grid-cols-2 gap-3">
          <Select
            label={t('recurringDrawer.frequency')}
            value={pattern}
            onChange={setPattern}
            options={PATTERNS.map((value) => ({ value, label: t(`patterns.${value}`) }))}
          />
          <Input label={t('recurringDrawer.nextRunDate')} type="date" value={nextRunDate} onChange={(e) => setNextRunDate(e.target.value)} required />
        </div>

        {templateType === 'SI' ? (
          <>
            <Select searchable label={t('common:fields.customer')} placeholder={t('recurringDrawer.searchCustomer')} value={activeCustomerId} onChange={setCustomerId} options={customers.map((c) => ({ value: c.id, label: c.businessName }))} />
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <Select searchable label={t('recurringDrawer.productService')} placeholder={t('recurringDrawer.searchProduct')} value={activeProductId} onChange={setProductId} options={products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))} />
              </div>
              <Input label={t('common:fields.quantity')} type="number" min="1" step="1" inputMode="numeric" isMono value={qty} onChange={(e) => setQty(e.target.value)} required />
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('recurringDrawer.amount')} isMono value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} required />
              <Select
                label={t('recurringDrawer.postingBehavior')}
                value={processAsDraft}
                onChange={setProcessAsDraft}
                options={[{ value: 'false', label: t('recurringDrawer.autoPost') }, { value: 'true', label: t('recurringDrawer.saveDraft') }]}
              />
            </div>
            <Select
              searchable
              label={templateType === 'ER' ? t('recurringDrawer.incomeAccount') : t('recurringDrawer.expenseAccount')}
              placeholder={t('recurringDrawer.searchAccount')}
              value={offsetCode}
              onChange={setOffsetCode}
              options={data.expenseAccounts.map((a) => ({ value: a.code, label: `${a.code} — ${a.name}` }))}
            />
            <Select
              label={templateType === 'JN' ? t('recurringDrawer.counterAccount') : t('recurringDrawer.bankAccount')}
              value={bankCode}
              onChange={setBankCode}
              options={data.bankAccounts.map((a) => ({ value: a.code, label: `${a.code} — ${a.name}` }))}
            />
          </>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" disabled={createTemplate.isPending}>{t('recurringDrawer.save')}</Button>
        </div>
      </form>
    </SheetDialog>
  );
}
