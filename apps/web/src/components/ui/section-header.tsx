import type { ReactNode } from 'react';
import { cn } from './cn';

export function Heading({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h1 className={cn('text-2xl/8 font-semibold tracking-tight text-zinc-950 sm:text-xl/8 dark:text-white', className)}>
      {children}
    </h1>
  );
}

export function Subheading({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h2 className={cn('text-base/7 font-semibold text-zinc-950 sm:text-sm/6 dark:text-white', className)}>
      {children}
    </h2>
  );
}

export interface SectionHeaderProps {
  title: string;
  subtitle: string;
  badge?: ReactNode;
  actions?: ReactNode;
}

export function SectionHeader({ title, subtitle, badge, actions }: SectionHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-zinc-950/10 pb-5 dark:border-white/10">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <Heading>{title}</Heading>
          {badge}
        </div>
        <p className="mt-1.5 max-w-[65ch] text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400">
          {subtitle}
        </p>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
