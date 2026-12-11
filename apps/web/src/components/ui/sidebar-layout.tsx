import { Dialog, DialogBackdrop, DialogPanel } from '@headlessui/react';
import { useTranslation } from 'react-i18next';
import { Menu, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from './cn';
import { useSidebarRail } from './use-sidebar-rail';

const RAIL_MOTION = 'duration-200 ease-[var(--ease-out-ui)] motion-reduce:transition-none';

export interface SidebarLayoutProps {
  isMobileSidebarOpen: boolean;
  onMobileSidebarChange: (open: boolean) => void;
  mobileHeader: ReactNode;
  renderSidebar: (isRail: boolean, onToggleRail?: () => void) => ReactNode;
  mobileBottomNav?: ReactNode;
  fillViewport?: boolean;
  children: ReactNode;
}

export function SidebarLayout({
  isMobileSidebarOpen,
  onMobileSidebarChange,
  mobileHeader,
  renderSidebar,
  mobileBottomNav,
  fillViewport = false,
  children,
}: SidebarLayoutProps) {
  const { t } = useTranslation('ui');
  const { isRail, toggleRail } = useSidebarRail();

  return (
    <div
      className={cn(
        'relative isolate flex min-h-dvh w-full bg-white max-lg:flex-col lg:bg-zinc-100 dark:bg-zinc-900 dark:lg:bg-zinc-950',
        fillViewport && 'lg:h-dvh'
      )}
    >
      <div
        data-sidebar-rail={isRail ? 'collapsed' : 'expanded'}
        className={cn('fixed inset-y-0 start-0 overflow-hidden max-lg:hidden', RAIL_MOTION, 'transition-[width]', isRail ? 'w-16' : 'w-64')}
      >
        <div className="h-full w-64">{renderSidebar(isRail, toggleRail)}</div>
      </div>

      <Dialog
        open={isMobileSidebarOpen}
        onClose={() => onMobileSidebarChange(false)}
        className="relative z-50 lg:hidden"
      >
        <DialogBackdrop
          transition
          className="fixed inset-0 bg-zinc-950/40 transition-opacity duration-200 ease-out data-closed:opacity-0"
        />
        <div className="fixed inset-0 flex">
          <DialogPanel
            transition
            className="w-full max-w-80 p-2 transition-transform duration-200 [transition-timing-function:var(--ease-drawer)] data-closed:-translate-x-full rtl:data-closed:translate-x-full"
          >
            <div className="flex h-full flex-col rounded-xl bg-white shadow-xl ring-1 ring-zinc-950/10 dark:bg-zinc-900 dark:ring-white/10">
              <div className="flex justify-end px-3 pt-3">
                <button
                  type="button"
                  onClick={() => onMobileSidebarChange(false)}
                  aria-label={t('nav.close')}
                  className="relative rounded-lg p-2 text-zinc-500 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <span className="absolute top-1/2 left-1/2 size-12 -translate-x-1/2 -translate-y-1/2" />
                  <X className="size-5" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">{renderSidebar(false)}</div>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-zinc-950/10 bg-white/95 px-3 py-2.5 backdrop-blur lg:hidden dark:border-white/10 dark:bg-zinc-900/95">
        <button
          type="button"
          onClick={() => onMobileSidebarChange(true)}
          aria-label={t('nav.open')}
          className="relative shrink-0 rounded-lg p-2 text-zinc-700 hover:bg-zinc-950/5 dark:text-zinc-300 dark:hover:bg-white/10"
        >
          <span className="absolute top-1/2 left-1/2 size-12 -translate-x-1/2 -translate-y-1/2" />
          <Menu className="size-5" />
        </button>
        <div className="min-w-0 flex-1">{mobileHeader}</div>
      </header>

      <main
        className={cn(
          'flex min-w-0 flex-1 flex-col pb-20 transition-[padding] lg:pe-2 lg:pt-2 lg:pb-2',
          RAIL_MOTION,
          isRail ? 'lg:ps-16' : 'lg:ps-64',
          fillViewport && 'lg:min-h-0'
        )}
      >
        <div
          className={cn(
            'min-w-0 grow px-4 py-5 sm:px-6 lg:rounded-lg lg:bg-white lg:shadow-xs lg:ring-1 lg:ring-zinc-950/5 dark:lg:bg-zinc-900 dark:lg:ring-white/10',
            fillViewport ? 'lg:flex lg:min-h-0 lg:flex-col lg:p-5' : 'lg:p-8'
          )}
        >
          <div
            className={
              fillViewport
                ? 'min-w-0 lg:flex lg:min-h-0 lg:w-full lg:flex-1 lg:flex-col'
                : 'mx-auto min-w-0 max-w-6xl'
            }
          >
            {children}
          </div>
        </div>
      </main>

      {mobileBottomNav}
    </div>
  );
}
