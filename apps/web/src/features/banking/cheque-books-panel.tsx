import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookMarked, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { requestJson } from '../../app/http-client';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { TableContainer } from '../../components/ui/table-container';
import { apiErrorMessage } from '../../app/api-error-message';

interface ChequeBookDto {
  id: string;
  bankCode: string;
  bankName: string;
  bookNumber: string;
  prefix: string;
  startNumber: number;
  endNumber: number;
  nextNumber: number;
  lowLeafAlert: number;
  remainingLeaves: number;
}

export interface ChequeBooksPanelProps {
  bankAccounts: Array<{ code: string; name: string }>;
}

const CHEQUE_BOOKS_KEY = ['banking-cheque-books'] as const;

export function ChequeBooksPanel({ bankAccounts }: ChequeBooksPanelProps) {
  const { t } = useTranslation(['banking', 'common']);
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [bankCode, setBankCode] = useState(bankAccounts[0]?.code ?? '');
  const [bookNumber, setBookNumber] = useState('');
  const [prefix, setPrefix] = useState('');
  const [startNumber, setStartNumber] = useState('100001');
  const [endNumber, setEndNumber] = useState('100050');

  const query = useQuery({
    queryKey: CHEQUE_BOOKS_KEY,
    queryFn: () => requestJson<{ chequeBooks: ChequeBookDto[] }>('/api/banking/cheque-books'),
  });

  const createMut = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      requestJson<{ ok: boolean }>('/api/banking/cheque-books', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: CHEQUE_BOOKS_KEY }),
  });

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      await createMut.mutateAsync({
        bankAccountCode: bankCode || bankAccounts[0]?.code,
        bookNumber: bookNumber.trim(),
        prefix: prefix.trim(),
        startNumber: Number(startNumber),
        endNumber: Number(endNumber),
        lowLeafAlert: 5,
      });
      toast.success(t('banking:books.created', { bookNumber }));
      setBookNumber('');
      setPrefix('');
      setOpen(false);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  const books = query.data?.chequeBooks ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookMarked className="size-4 text-zinc-500" />
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
            {t('banking:books.title', { count: books.length })}
          </h3>
        </div>
        <Button size="xs" variant="outline" onClick={() => setOpen(true)} disabled={bankAccounts.length === 0}>
          <Plus className="size-3.5" /> {t('banking:books.new')}
        </Button>
      </div>

      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
          <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 text-start">{t('banking:books.bank')}</th>
              <th className="px-4 py-2.5 text-start">{t('banking:books.bookNo')}</th>
              <th className="px-4 py-2.5 text-start">{t('banking:books.leafRange')}</th>
              <th className="px-4 py-2.5 text-end">{t('banking:books.nextLeaf')}</th>
              <th className="px-4 py-2.5 text-end">{t('banking:books.remaining')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {books.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-5 text-center text-zinc-500">
                  {t('banking:books.empty')}
                </td>
              </tr>
            ) : (
              books.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-2.5 font-medium">{b.bankCode} · {b.bankName}</td>
                  <td className="px-4 py-2.5 font-mono-num">{b.bookNumber}</td>
                  <td className="px-4 py-2.5 font-mono-num text-zinc-500">{b.prefix}{b.startNumber} – {b.prefix}{b.endNumber}</td>
                  <td className="px-4 py-2.5 text-end font-mono-num">{b.prefix}{b.nextNumber}</td>
                  <td className="px-4 py-2.5 text-end">
                    <Badge color={b.remainingLeaves <= b.lowLeafAlert ? 'amber' : 'emerald'}>
                      {t('banking:books.leaves', { count: b.remainingLeaves })}
                    </Badge>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableContainer>

      <SheetDialog isOpen={open} onClose={() => setOpen(false)} title={t('banking:books.dialogTitle')} size="md">
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <Select
            label={t('banking:books.bankAccount')}
            value={bankCode || bankAccounts[0]?.code || ''}
            onChange={setBankCode}
            options={bankAccounts.map((a) => ({ value: a.code, label: `${a.code} · ${a.name}` }))}
          />
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('banking:books.bookNumber')} value={bookNumber} onChange={(e) => setBookNumber(e.target.value)} placeholder="MBL-2026-01" required />
            <Input label={t('banking:books.prefix')} value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="CHQ-" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('banking:books.startLeaf')} type="number" min={1} isMono value={startNumber} onChange={(e) => setStartNumber(e.target.value)} required />
            <Input label={t('banking:books.endLeaf')} type="number" min={1} isMono value={endNumber} onChange={(e) => setEndNumber(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t('common:actions.cancel')}</Button>
            <Button type="submit" disabled={createMut.isPending}>{t('banking:books.save')}</Button>
          </div>
        </form>
      </SheetDialog>
    </div>
  );
}
