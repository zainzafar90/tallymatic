import type { ReactNode } from 'react';
import { cn } from './cn';

export type BadgeColor = 'emerald' | 'lime' | 'amber' | 'rose' | 'sky' | 'zinc';

export interface BadgeProps {
  color?: BadgeColor;
  children: ReactNode;
  className?: string;
}

const COLOR_CLASSES: Record<BadgeColor, string> = {
  emerald: 'bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
  lime: 'bg-lime-400/20 text-lime-700 dark:bg-lime-400/15 dark:text-lime-300',
  amber: 'bg-amber-400/20 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300',
  rose: 'bg-rose-500/15 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
  sky: 'bg-sky-500/15 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  zinc: 'bg-zinc-600/10 text-zinc-700 dark:bg-white/10 dark:text-zinc-300',
};

export function Badge({ color = 'zinc', children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-x-1.5 rounded-md px-2 py-0.5 text-sm/5 font-medium sm:text-xs/5',
        COLOR_CLASSES[color],
        className
      )}
    >
      {children}
    </span>
  );
}
