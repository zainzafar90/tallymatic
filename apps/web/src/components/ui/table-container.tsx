import type { ReactNode } from 'react';
import { cn } from './cn';

export interface TableContainerProps {
  children: ReactNode;
  className?: string;
  stickyHeader?: boolean;
}

export function TableContainer({ children, className, stickyHeader = false }: TableContainerProps) {
  if (stickyHeader) {
    return (
      <div
        className={cn(
          'min-h-0 flex-1 overflow-auto rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60',
          '[&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-10 [&_thead_th]:bg-zinc-50 dark:[&_thead_th]:bg-zinc-900',
          '[&_thead_th]:shadow-[inset_0_-1px_0_0_rgba(9,9,11,0.1)] dark:[&_thead_th]:shadow-[inset_0_-1px_0_0_rgba(255,255,255,0.1)]',
          className
        )}
      >
        {children}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'overflow-x-auto whitespace-nowrap rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60',
        className
      )}
    >
      <div className="inline-block min-w-full align-middle">{children}</div>
    </div>
  );
}
