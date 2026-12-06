import type { InputHTMLAttributes } from 'react';
import { cn } from './cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  isMono?: boolean;
}

export function Input({ label, isMono = false, id, className, ...props }: InputProps) {
  const inputNode = (
    <input
      id={id}
      className={cn(
        'block w-full appearance-none rounded-lg border border-zinc-950/10 bg-white px-3.5 py-2.5 text-base/6 text-zinc-950 shadow-2xs placeholder:text-zinc-400 hover:border-zinc-950/20 focus:border-zinc-950 focus:outline-none sm:px-3 sm:py-1.5 sm:text-sm/6 dark:border-white/10 dark:bg-white/5 dark:text-white dark:placeholder:text-zinc-500 dark:hover:border-white/20 dark:focus:border-white/40',
        isMono && 'font-mono-num',
        className
      )}
      {...props}
    />
  );

  if (!label) {
    return inputNode;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={id}
        className="block text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-zinc-200"
      >
        {label}
      </label>
      {inputNode}
    </div>
  );
}
