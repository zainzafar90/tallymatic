import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { JournalRegisterDto } from './accounting.api';
import { useManualJournalMutations } from './accounting.queries';

interface DraftLine {
  accountCode: string;
  debit: string;
  credit: string;
}

export interface ManualJournalDrawerProps {
  isOpen: boolean;
  register: JournalRegisterDto;
  onClose: () => void;
}

export function ManualJournalDrawer({ isOpen, register, onClose }: ManualJournalDrawerProps) {
  const firstCode = register.accounts[0]?.code ?? '';
  const secondCode = register.accounts[1]?.code ?? firstCode;

  const [entryDate, setEntryDate] = useState(register.today);
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    { accountCode: firstCode, debit: '', credit: '' },
    { accountCode: secondCode, debit: '', credit: '' },
  ]);

  const { t } = useLocale();
  const { postJournal } = useManualJournalMutations();

  const totalDr = lines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
  const totalCr = lines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0);
  const isBalanced = totalDr > 0 && Math.abs(totalDr - totalCr) < 0.005;

  const accountOptions = register.accounts.map((a) => ({
    value: a.code,
    label: `${a.code} · ${a.name}`,
  }));

  function updateLine(index: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  function addLine() {
    setLines((prev) => [...prev, { accountCode: firstCode, debit: '', credit: '' }]);
  }

  function removeLine(index: number) {
    setLines((prev) => (prev.length > 2 ? prev.filter((_, i) => i !== index) : prev));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    try {
      const res = await postJournal.mutateAsync({
        entryDate,
        memo,
        lines: lines.map((line) => ({
          accountCode: line.accountCode,
          debitMajor: line.debit ? line.debit : '0',
          creditMajor: line.credit ? line.credit : '0',
        })),
      });

      toast.success(`Posted balanced Journal Voucher ${res.journal.voucherNo}`);
      setMemo('');
      onClose();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      title="Post Manual Journal Voucher (JN)"
      subtitle="Strict atomic double-entry — debits must equal credits to the paisa"
      size="lg"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Input id="jv-date" type="date" label="Entry Date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} required />
          <div className="sm:col-span-2">
            <Input id="jv-memo" label="Narration / Memo" placeholder="e.g., Accrued rent adjustment" value={memo} onChange={(e) => setMemo(e.target.value)} required />
          </div>
        </div>

        <div className="space-y-2">
          {lines.map((line, idx) => (
            <div key={idx} className="grid grid-cols-12 items-end gap-2">
              <div className="col-span-6">
                <Select
                  searchable
                  label={idx === 0 ? 'Account' : undefined}
                  placeholder="Search account code or name..."
                  value={line.accountCode}
                  options={accountOptions}
                  onChange={(v) => updateLine(idx, { accountCode: v })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label={idx === 0 ? 'Debit' : undefined}
                  placeholder="0.00"
                  value={line.debit}
                  onChange={(e) => updateLine(idx, { debit: e.target.value, credit: e.target.value ? '' : line.credit })}
                  isMono
                />
              </div>
              <div className="col-span-3">
                <Input
                  label={idx === 0 ? 'Credit' : undefined}
                  placeholder="0.00"
                  value={line.credit}
                  onChange={(e) => updateLine(idx, { credit: e.target.value, debit: e.target.value ? '' : line.debit })}
                  isMono
                />
              </div>
              <div className="col-span-1 pb-1">
                <button
                  type="button"
                  onClick={() => removeLine(idx)}
                  disabled={lines.length <= 2}
                  aria-label="Remove line"
                  className="cursor-pointer rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-white/10"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-950/10 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-white/10 dark:bg-white/5">
          <Button type="button" size="xs" variant="outline" onClick={addLine}>
            <Plus className="size-3.5" /> Add Line
          </Button>
          <div className="flex items-center gap-3 font-mono-num">
            <span>Dr {formatCurrency(totalDr, t.currencyPrefix)}</span>
            <span>Cr {formatCurrency(totalCr, t.currencyPrefix)}</span>
            <Badge color={isBalanced ? 'emerald' : 'rose'}>
              {isBalanced ? 'Balanced' : 'Out of Balance'}
            </Badge>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!isBalanced || postJournal.isPending}>
            {postJournal.isPending ? 'Posting...' : 'Post Journal Voucher'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
