import { Trans, useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './button';

export interface PaginationBarProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
}

export function PaginationBar({ page, pageSize, total, onPageChange }: PaginationBarProps) {
  const { t } = useTranslation('ui');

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
        <Trans
          t={t}
          i18nKey="pagination.showing"
          values={{ start: start.toLocaleString(), end: end.toLocaleString(), total: total.toLocaleString() }}
          components={{ b: <strong className="text-zinc-950 dark:text-white" /> }}
        />
      </span>
      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="outline" disabled={safePage <= 0} onClick={() => onPageChange(safePage - 1)}>
          <ChevronLeft className="size-3.5 rtl:rotate-180" /> {t('pagination.previous')}
        </Button>
        <span className="px-2 font-mono-num text-[11px]">
          {t('pagination.page', { page: safePage + 1, pages: totalPages })}
        </span>
        <Button size="xs" variant="outline" disabled={safePage >= totalPages - 1} onClick={() => onPageChange(safePage + 1)}>
          {t('pagination.next')} <ChevronRight className="size-3.5 rtl:rotate-180" />
        </Button>
      </div>
    </div>
  );
}
