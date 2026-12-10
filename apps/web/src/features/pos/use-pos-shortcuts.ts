import { useEffect, useRef, type RefObject } from 'react';

const MULTIPLIER_RE = /^(\d{1,3})\*(.*)$/;

export function parsePosSearchQuery(raw: string): { qty: number; term: string } {
  const trimmed = raw.trim();
  const match = MULTIPLIER_RE.exec(trimmed);

  if (!match) {
    return { qty: 1, term: trimmed };
  }

  const parsedQty = Number(match[1]);

  if (!Number.isFinite(parsedQty) || parsedQty < 1) {
    return { qty: 1, term: trimmed };
  }

  return { qty: Math.min(parsedQty, 999), term: (match[2] ?? '').trim() };
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tag = target.tagName;

  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function focusAndSelect(ref: RefObject<HTMLInputElement | null>): void {
  ref.current?.focus();
  ref.current?.select();
}

export interface PosShortcutConfig {
  searchInputRef: RefObject<HTMLInputElement | null>;
  tenderInputRef: RefObject<HTMLInputElement | null>;
  discountInputRef: RefObject<HTMLInputElement | null>;
  onToggleSaleType: () => void;
  onCheckout: () => void;
}

export function usePosShortcuts(config: PosShortcutConfig): void {
  const ref = useRef(config);

  ref.current = config;

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'F2' || (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !isEditableTarget(event.target))) {
        event.preventDefault();
        focusAndSelect(ref.current.searchInputRef);

        return;
      }

      if (event.key === 'F4') {
        event.preventDefault();
        focusAndSelect(ref.current.tenderInputRef);

        return;
      }

      if (event.key === 'F6') {
        event.preventDefault();
        focusAndSelect(ref.current.discountInputRef);

        return;
      }

      if (event.key === 'F7') {
        event.preventDefault();
        ref.current.onToggleSaleType();

        return;
      }

      if (event.key === 'F9' || ((event.metaKey || event.ctrlKey) && event.key === 'Enter')) {
        event.preventDefault();
        ref.current.onCheckout();
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
}
