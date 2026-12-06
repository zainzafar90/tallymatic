import { useEffect, useRef } from 'react';
import { Plus } from 'lucide-react';
import type { AppSection } from './nav-items';

export interface QuickCreateMenuProps {
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  onNavigate: (section: AppSection) => void;
}

const COLUMNS: Array<{ heading: string; items: Array<{ label: string; section: AppSection }> }> = [
  {
    heading: 'Sales',
    items: [
      { label: 'New Sales Invoice', section: 'new-invoice' },
      { label: 'Record Receipt', section: 'record-receipt' },
      { label: 'Invoices & Credits', section: 'sales-invoices' },
      { label: 'Quotation / Order', section: 'sales-pipeline' },
    ],
  },
  {
    heading: 'Purchases',
    items: [
      { label: 'New Supplier Bill', section: 'new-supplier-bill' },
      { label: 'Bills & Purchase Orders', section: 'purchases' },
      { label: 'Suppliers Directory', section: 'purchase-suppliers' },
    ],
  },
  {
    heading: 'Inventory',
    items: [
      { label: 'Products & Stock', section: 'inventory-products' },
      { label: 'Wholesale Price Lists', section: 'price-lists' },
      { label: 'Warehouses & Transfers', section: 'warehouses' },
      { label: 'Warranty & Claims', section: 'warranty' },
    ],
  },
  {
    heading: 'Accounts',
    items: [
      { label: 'Manual Journal Entry', section: 'accounting' },
      { label: 'Balances & Banking', section: 'banking' },
      { label: 'Reports Center', section: 'reports' },
      { label: 'Import CSV Data', section: 'platform' },
    ],
  },
];

export function QuickCreateMenu({ isOpen, onToggle, onClose, onNavigate }: QuickCreateMenuProps) {
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handleClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onClose();
      }
    }

    document.addEventListener('mousedown', handleClick);

    return () => document.removeEventListener('mousedown', handleClick);
  }, [isOpen, onClose]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-label="Quick Create"
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-zinc-950 px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
      >
        <Plus className="size-3.5" />
        <span>New</span>
      </button>

      {isOpen && (
        <div
          role="menu"
          className="absolute end-0 top-10 z-40 w-[min(92vw,36rem)] rounded-xl border border-zinc-950/10 bg-white p-4 shadow-xl ring-1 ring-zinc-950/5 dark:border-white/10 dark:bg-zinc-900 dark:ring-white/10"
        >
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {COLUMNS.map((col) => (
              <div key={col.heading} className="space-y-1.5">
                <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  {col.heading}
                </p>
                {col.items.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      onNavigate(item.section);
                      onClose();
                    }}
                    className="block w-full cursor-pointer rounded-md px-2 py-1.5 text-start text-xs font-medium text-zinc-700 hover:bg-zinc-950/5 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
