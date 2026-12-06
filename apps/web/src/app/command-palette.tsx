import type { AppSection } from './desktop-sidebar';

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (section: AppSection) => void;
}

const JUMP_ITEMS: Array<{ label: string; section: AppSection }> = [
  { label: 'Khata / Counter — Party Ledger & Tranches', section: 'khata' },
  { label: 'Purchases & Supplier Khata — POs, Bills (VI) & WHT Payouts', section: 'purchases' },
  { label: 'Banking & Treasury — Cashboxes, Off-Ledger PDCs & Contra', section: 'banking' },
  { label: 'Master Directory — Customers, Suppliers, Products & Divisions', section: 'masters' },
  { label: 'Shelf-Warranty Lots & Supplier RMA Board', section: 'warranty' },
  { label: 'General Ledger — Trial Balance, P&L & Division Cashbox', section: 'accounting' },
  { label: 'Reports Center — 413 Presets Across 23 SQL Engines', section: 'reports' },
];

/* Zero animation on keyboard-invoked palette per emil-design-eng */
export function CommandPalette({ isOpen, onClose, onNavigate }: CommandPaletteProps) {
  if (!isOpen) {
    return null;
  }

  function handleJump(section: AppSection) {
    onNavigate(section);
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick Jump Command Palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-zinc-950/40 pt-24 dark:bg-black/65"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-zinc-950/10 bg-white p-3 shadow-2xl dark:border-white/10 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
          Quick Jump (Esc to close)
        </p>
        <div className="space-y-1 text-sm">
          {JUMP_ITEMS.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => handleJump(item.section)}
              className="w-full cursor-pointer rounded-lg px-3 py-2 text-start text-zinc-900 hover:bg-zinc-950/5 dark:text-zinc-100 dark:hover:bg-white/10"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
