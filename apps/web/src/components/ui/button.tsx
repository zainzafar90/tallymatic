import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'dark' | 'outline' | 'danger' | 'dangerOutline' | 'ghost';
export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'border-emerald-700/90 bg-emerald-600 text-white shadow-xs inset-shadow-2xs inset-shadow-white/15 hover:bg-emerald-500 dark:border-emerald-500/20 dark:bg-emerald-600 dark:hover:bg-emerald-500',
  dark:
    'border-zinc-950/90 bg-zinc-900 text-white shadow-xs inset-shadow-2xs inset-shadow-white/15 hover:bg-zinc-800 dark:border-white/10 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200',
  outline:
    'border-zinc-950/10 bg-white text-zinc-950 shadow-2xs hover:bg-zinc-950/[2.5%] dark:border-white/15 dark:bg-white/5 dark:text-white dark:hover:bg-white/10',
  danger:
    'border-rose-700/90 bg-rose-600 text-white shadow-xs inset-shadow-2xs inset-shadow-white/15 hover:bg-rose-500 dark:border-rose-500/20',
  dangerOutline:
    'border-rose-500/25 bg-white text-rose-700 shadow-2xs hover:bg-rose-500/10 dark:border-rose-400/25 dark:bg-rose-500/5 dark:text-rose-400 dark:hover:bg-rose-500/15',
  ghost:
    'border-transparent bg-transparent text-zinc-600 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'h-8 px-2.5 text-sm sm:h-7 sm:text-xs',
  sm: 'h-9 px-3 text-sm sm:h-8 sm:text-xs',
  md: 'h-11 px-3.5 text-base sm:h-9 sm:text-sm',
};

export function TouchTarget({ children }: { children: ReactNode }) {
  return (
    <>
      <span
        className="absolute top-1/2 left-1/2 size-[max(100%,3rem)] -translate-x-1/2 -translate-y-1/2 pointer-fine:hidden"
        aria-hidden="true"
      />
      {children}
    </>
  );
}

export function Button({
  variant = 'outline',
  size = 'md',
  type = 'button',
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'relative isolate inline-flex cursor-pointer items-center justify-center gap-x-2 rounded-lg border font-semibold transition-[transform,background-color,border-color] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:pointer-events-none disabled:opacity-50',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      {...props}
    >
      <TouchTarget>{children}</TouchTarget>
    </button>
  );
}
