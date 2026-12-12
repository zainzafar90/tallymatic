import { minorStringToBigInt, minorToNumber } from '@tezaccount/shared';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { InlineReceiptPanel } from './inline-receipt-panel';
import { receiptMinor, type ReceiptDraft } from './invoice-post-payload';
import { CASH_ACCOUNT_CODE } from './payment-method-account';

export function emptyReceipt(): ReceiptDraft {
  return { id: crypto.randomUUID(), amount: '', bank: '', mode: 'cash', notes: '' };
}

interface ReceiptRowsProps {
  rows: ReceiptDraft[];
  onChange: (rows: ReceiptDraft[]) => void;
  bankAccounts: Array<{ code: string; name: string }>;
  canSplit: boolean;
  totalMinor?: string;
  currencyPrefix: string;
}

export function InlineReceiptRows({ rows, onChange, bankAccounts, canSplit, totalMinor, currencyPrefix }: ReceiptRowsProps) {
  const { t } = useTranslation(['sales', 'common']);
  const split = rows.length > 1;
  const remaining = minorStringToBigInt(totalMinor ?? '0') - receiptMinor(rows);

  function update(row: ReceiptDraft, change: Partial<ReceiptDraft>) {
    onChange(rows.map(current => current.id === row.id ? { ...current, ...change } : current));
  }

  return (
    <div className="space-y-3">
      {rows.map((row, i) => {
        const label = split ? t('inlineReceipt.row', { number: i + 1 }) : t('settlement.receivedInto');
        const available = remaining + receiptMinor([row]);

        return (
          <div key={row.id} role="group" aria-label={label} className="space-y-2">
            <InlineReceiptPanel
              alwaysOpen isOpen title={label} bankAccounts={bankAccounts}
              activeBank={row.bank} cashAccountCode={CASH_ACCOUNT_CODE} mode={row.mode} amount={row.amount}
              estimatedTotal={minorToNumber(available > 0n ? available : 0n)}
              currencyPrefix={currencyPrefix} onToggle={() => undefined} onChangeBank={bank => update(row, { bank })}
              onChangeMode={mode => update(row, { mode })} onChangeAmount={amount => update(row, { amount })}
            />
            {(split || row.notes) && (
              <div className="flex items-end gap-3">
                <div className="flex-1">
                  <Input label={t('common:fields.notes')} placeholder={t('common:states.optional')} value={row.notes} maxLength={500} onChange={e => update(row, { notes: e.target.value })} />
                </div>
                {split && (
                  <Button type="button" variant="outline" onClick={() => onChange(rows.filter(r => r.id !== row.id))}>
                    <Trash2 className="size-4" /> {t('inlineReceipt.remove')}
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {canSplit && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" disabled={rows.length >= 25} onClick={() => onChange([...rows, emptyReceipt()])}>
            <Plus className="size-4" /> {t('inlineReceipt.add')}
          </Button>
          {split && totalMinor !== undefined && (
            <span className="text-sm" role="status">
              {remaining < 0n ? t('inlineReceipt.excess') : t('inlineReceipt.remaining')} · {formatDisplayCurrency(minorToNumber(remaining), currencyPrefix)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
