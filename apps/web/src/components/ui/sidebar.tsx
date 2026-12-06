import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export function Sidebar({ children, className }: { children: ReactNode; className?: string }) {
  return <nav className={cn('flex h-full min-h-0 flex-col', className)}>{children}</nav>;
}

export function SidebarHeader({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col border-b border-zinc-950/5 p-4 dark:border-white/5', className)}>
      {children}
    </div>
  );
}

export function SidebarBody({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-1 flex-col gap-6 overflow-y-auto p-4', className)}>
      {children}
    </div>
  );
}

export function SidebarFooter({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col border-t border-zinc-950/5 p-4 dark:border-white/5', className)}>
      {children}
    </div>
  );
}

export function SidebarHeading({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-1 px-2 text-xs/6 font-medium text-zinc-500 dark:text-zinc-400">{children}</h3>
  );
}

export function SidebarSection({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-0.5">{children}</div>;
}

export interface SidebarItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  isCurrent?: boolean;
  badge?: ReactNode;
}

export function SidebarItem({
  isCurrent = false,
  badge,
  className,
  children,
  ...props
}: SidebarItemProps) {
  return (
    <span className="relative">
      {isCurrent && (
        <span
          aria-hidden="true"
          className="absolute inset-y-2 -start-4 w-0.5 rounded-full bg-zinc-950 dark:bg-white"
        />
      )}
      <button
        type="button"
        className={cn(
          'flex h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 text-start text-base font-medium transition-colors duration-150 sm:h-9 sm:text-sm',
          isCurrent
            ? 'bg-zinc-950/5 text-zinc-950 dark:bg-white/10 dark:text-white'
            : 'text-zinc-700 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/5 dark:hover:text-white',
          className
        )}
        {...props}
      >
        <span className="flex min-w-0 flex-1 items-center gap-3">{children}</span>
        {badge}
      </button>
    </span>
  );
}
