import { cn } from './cn';

export interface DividerProps {
  isSoft?: boolean;
  className?: string;
}

export function Divider({ isSoft = false, className }: DividerProps) {
  return (
    <hr
      className={cn(
        'w-full border-t',
        isSoft ? 'border-zinc-950/5 dark:border-white/5' : 'border-zinc-950/10 dark:border-white/10',
        className
      )}
    />
  );
}
