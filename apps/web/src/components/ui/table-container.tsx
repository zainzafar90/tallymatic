import type { ReactNode } from 'react';
import { cn } from './cn';

export function TableContainer({ children, className }: { children: ReactNode; className?: string }) {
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
