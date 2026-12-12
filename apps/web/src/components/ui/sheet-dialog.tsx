import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from './cn';

export interface SheetDialogProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  size?: 'md' | 'lg' | 'xl' | '2xl' | 'full';
  layout?: 'scroll' | 'fill' | 'page';
  onClose: () => void;
  children: ReactNode;
}

const SIZE_CLASSES = {
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
  '2xl': 'sm:max-w-5xl',
  full: 'sm:max-w-6xl',
};

export function SheetDialog({
  isOpen,
  title,
  subtitle,
  size = 'lg',
  layout = 'scroll',
  onClose,
  children,
}: SheetDialogProps) {
  const { t } = useTranslation('ui');

  return (
    <Dialog open={isOpen} onClose={onClose} className="relative z-50">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-zinc-950/40 backdrop-blur-[1px] transition-opacity duration-200 ease-out data-closed:opacity-0 dark:bg-black/65"
      />

      <div className="fixed inset-0 z-10 overflow-hidden">
        <div className="flex h-full items-end justify-center p-0 sm:items-center sm:p-4">
          <DialogPanel
            transition={layout !== 'page'}
            className={cn(
              'flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl ring-1 ring-zinc-950/10 transition-[transform,opacity] duration-200 [transition-timing-function:var(--ease-drawer)] data-closed:translate-y-full data-closed:opacity-0 sm:max-h-[90dvh] sm:rounded-2xl sm:data-closed:translate-y-0 sm:data-closed:scale-95 dark:bg-zinc-900 dark:ring-white/10',
              layout === 'page' && 'h-[92dvh]',
              SIZE_CLASSES[size]
            )}
          >
            <div className="shrink-0 border-b border-zinc-950/10 bg-white px-5 pt-4 pb-3.5 sm:px-6 sm:pt-5 dark:border-white/10 dark:bg-zinc-900">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-zinc-300 sm:hidden dark:bg-zinc-700" />
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <DialogTitle className="text-lg/6 font-semibold text-zinc-950 dark:text-white">
                    {title}
                  </DialogTitle>
                  {subtitle && (
                    <p className="mt-0.5 text-sm/5 text-zinc-500 dark:text-zinc-400">{subtitle}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('sheet.closeDialog')}
                  className="relative -me-1 rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <span className="absolute top-1/2 left-1/2 size-12 -translate-x-1/2 -translate-y-1/2 pointer-fine:hidden" />
                  <X className="size-5 sm:size-4" />
                </button>
              </div>
            </div>

            <div
              className={cn(
                'min-h-0 flex-1 px-5 py-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:px-6 sm:pb-6',
                layout === 'scroll' ? 'overflow-y-auto' : 'flex flex-col overflow-hidden'
              )}
            >
              {children}
            </div>
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}
