import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { ChevronDown, FilePlus2, Layers, Receipt, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';

export interface SalesInvoicesHeaderActionsProps {
  returnsMode?: boolean;
  onNavigate: NavigateFn;
  onOpenBatch: () => void;
  onOpenQuickReturn: () => void;
}

const MENU_ITEM_CLASS = 'block w-full cursor-pointer rounded-lg px-3 py-2 text-start text-xs font-medium text-zinc-800 data-focus:bg-zinc-950/5 dark:text-zinc-200 dark:data-focus:bg-white/10';

export function SalesInvoicesHeaderActions({ returnsMode, onNavigate, onOpenBatch, onOpenQuickReturn }: SalesInvoicesHeaderActionsProps) {
  const { t } = useTranslation('sales');

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="xs" variant={returnsMode ? 'primary' : 'outline'} onClick={onOpenQuickReturn}>
        <RotateCcw className="size-3.5" /> {t('invoices.returnClaim')}
      </Button>
      {!returnsMode && (
        <Button size="xs" variant="outline" onClick={onOpenBatch}>
          <Layers className="size-3.5" /> {t('invoices.batchInvoices')}
        </Button>
      )}
      <Button size="xs" variant="outline" onClick={() => onNavigate('record-receipt')}>
        <Receipt className="size-3.5" /> {t('invoices.recordReceipt')}
      </Button>
      <Menu>
        <MenuButton
          className={
            returnsMode
              ? 'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-950/15 bg-white px-2.5 text-sm font-semibold text-zinc-900 shadow-xs hover:bg-zinc-50 sm:h-7 sm:text-xs dark:border-white/15 dark:bg-white/5 dark:text-zinc-100 dark:hover:bg-white/10'
              : 'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-emerald-700/90 bg-emerald-600 px-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-500 sm:h-7 sm:text-xs'
          }
        >
          <FilePlus2 className="size-3.5" />
          <span>{t('invoices.createNew')}</span>
          <ChevronDown className="size-3.5" />
        </MenuButton>
        <MenuItems
          anchor={{ to: 'bottom end', gap: 6, padding: 12 }}
          className="z-[60] w-52 rounded-xl border border-zinc-950/10 bg-white/95 p-1.5 shadow-xl ring-1 ring-zinc-950/5 backdrop-blur-xl focus:outline-none dark:border-white/10 dark:bg-zinc-900/95 dark:ring-white/10"
        >
          <MenuItem>
            <button type="button" onClick={() => onNavigate('new-invoice')} className={MENU_ITEM_CLASS}>
              {t('invoices.menu.newInvoice')}
            </button>
          </MenuItem>
          <MenuItem>
            <button type="button" onClick={onOpenBatch} className={MENU_ITEM_CLASS}>
              {t('invoices.menu.batchInvoices')}
            </button>
          </MenuItem>
          <MenuItem>
            <button type="button" onClick={() => onNavigate('sales-quotation-workbench')} className={MENU_ITEM_CLASS}>
              {t('invoices.menu.quoteOrder')}
            </button>
          </MenuItem>
        </MenuItems>
      </Menu>
    </div>
  );
}
