import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './button';

export interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
}

export function PaginationBar({ page, pageSize, total, onPageChange }: PaginationBarProps) {
  if (total <= pageSize) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(page, 0), totalPages - 1);
  const start = safePage * pageSize + 1;
  const end = Math.min(total, (safePage + 1) * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-950/10 bg-white px-4 py-2.5 text-xs text-zinc-600 dark:border-white/10 dark:bg-zinc-900/60 dark:text-zinc-400">
      <span className="font-mono-num">
        Showing <strong className="text-zinc-950 dark:text-white">{start.toLocaleString()}–{end.toLocaleString()}</strong> of{' '}
        <strong className="text-zinc-950 dark:text-white">{total.toLocaleString()}</strong>
      </span>
      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="outline" disabled={safePage <= 0} onClick={() => onPageChange(safePage - 1)}>
          <ChevronLeft className="size-3.5" /> Prev
        </Button>
        <span className="px-2 font-mono-num text-[11px]">
          Page {safePage + 1} / {totalPages}
        </span>
        <Button size="xs" variant="outline" disabled={safePage >= totalPages - 1} onClick={() => onPageChange(safePage + 1)}>
          Next <ChevronRight className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
