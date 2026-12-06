import { useState } from 'react';
import { COMMAND_JUMP_ITEMS, type AppSection } from './nav-items';

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (section: AppSection) => void;
}

/* Zero animation on keyboard-invoked palette per emil-design-eng */
export function CommandPalette({ isOpen, onClose, onNavigate }: CommandPaletteProps) {
  const [query, setQuery] = useState('');

  if (!isOpen) {
    return null;
  }

  const term = query.trim().toLowerCase();
  const filtered = term
    ? COMMAND_JUMP_ITEMS.filter((item) => item.label.toLowerCase().includes(term))
    : COMMAND_JUMP_ITEMS;

  function handleJump(section: AppSection) {
    setQuery('');
    onNavigate(section);
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick Jump Command Palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-zinc-950/40 pt-20 dark:bg-black/65"
      onClick={onClose}
    >
      <div
        className="max-h-[70vh] w-full max-w-md overflow-hidden rounded-xl border border-zinc-950/10 bg-white p-3 shadow-2xl dark:border-white/10 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Jump to invoices, bills, reports, settings..."
          className="mb-2 w-full rounded-lg border border-zinc-950/10 bg-zinc-50 px-3 py-2 text-sm text-zinc-950 outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-zinc-950 dark:text-white"
        />
        <div className="max-h-[52vh] space-y-0.5 overflow-y-auto text-sm">
          {filtered.map((item) => (
            <button
              key={item.section}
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
