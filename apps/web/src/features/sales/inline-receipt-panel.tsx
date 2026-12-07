import { ChevronDown, ChevronRight } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';

export interface InlineReceiptPanelProps {
  isOpen: boolean;
  onToggle: () => void;
  bankAccounts: Array<{ code: string; name: string }>;
  activeBank: string;
  mode: string;
  amount: string;
  estimatedTotal: number;
  currencyPrefix: string;
  onChangeBank: (code: string) => void;
  onChangeMode: (mode: string) => void;
  onChangeAmount: (amount: string) => void;
}

export function InlineReceiptPanel({
  isOpen,
  onToggle,
  bankAccounts,
  activeBank,
  mode,
  amount,
  estimatedTotal,
  currencyPrefix,
  onChangeBank,
  onChangeMode,
  onChangeAmount,
}: InlineReceiptPanelProps) {
  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full cursor-pointer items-center justify-between px-4 py-3 text-start text-xs font-semibold text-zinc-800 dark:text-zinc-200"
      >
        <span className="inline-flex items-center gap-2">
          {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4 rtl:rotate-180" />}
          Add Immediate Receipt (Optional Cash / Bank Payment)
        </span>
        {isOpen && Number(amount) > 0 && (
          <Badge color="emerald">Receiving {formatCurrency(Number(amount), currencyPrefix)}</Badge>
        )}
      </button>
      {isOpen && (
        <div className="grid grid-cols-1 gap-3 border-t border-zinc-950/10 p-4 md:grid-cols-3 dark:border-white/10">
          <Select
            label="Deposit Account"
            value={activeBank}
            options={bankAccounts.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }))}
            onChange={onChangeBank}
          />
          <Select
            label="Mode"
            value={mode}
            options={[
              { value: 'cash', label: 'Cash' },
              { value: 'bank_transfer', label: 'Bank Transfer / IBFT' },
              { value: 'cheque', label: 'Cheque' },
            ]}
            onChange={onChangeMode}
          />
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Input
                label="Amount Received Now"
                placeholder={String(estimatedTotal || '')}
                value={amount}
                onChange={(e) => onChangeAmount(e.target.value)}
                isMono
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={estimatedTotal <= 0}
              onClick={() => onChangeAmount(estimatedTotal.toFixed(2))}
            >
              Pay Full
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
