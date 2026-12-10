import { useEffect, useRef, type RefObject } from 'react';
import {
  hasOpenOverlay,
  isEditableTarget,
  type GridNavDirection,
  type PosCatalogKeyboardHandle,
} from './pos-keyboard-utils';

export {
  hasOpenOverlay,
  isEditableTarget,
  isEmptyPosSearchTarget,
  isMacPlatform,
  parsePosSearchQuery,
  type GridNavDirection,
  type PosCatalogKeyboardHandle,
} from './pos-keyboard-utils';

const PRINTABLE_TYPE_RE = /^[a-zA-Z0-9*]$/;
const ARROW_TO_DIR: Record<string, GridNavDirection> = {
  ArrowRight: 'right',
  ArrowLeft: 'left',
  ArrowDown: 'down',
  ArrowUp: 'up',
};

function focusAndSelect(el: HTMLInputElement | null): void {
  el?.focus();
  el?.select();
}

function focusById(id: string): void {
  const el = document.getElementById(id);

  if (el instanceof HTMLElement) {
    el.focus();
  }
}

export interface PosShortcutConfig {
  searchInputRef: RefObject<HTMLInputElement | null>;
  tenderInputRef: RefObject<HTMLInputElement | null>;
  discountInputRef: RefObject<HTMLInputElement | null>;
  catalogNavRef: RefObject<PosCatalogKeyboardHandle | null>;
  customerInputId: string;
  onFocusDiscountMissing: () => void;
  onToggleSaleType: () => void;
  onAdjustLastQty: (delta: number) => void;
  onClearCart: () => void;
  onCheckout: () => void;
}

export function usePosShortcuts(config: PosShortcutConfig): void {
  const ref = useRef(config);

  ref.current = config;

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const cfg = ref.current;
      const target = event.target;
      const overlayOpen = hasOpenOverlay();
      const mod = event.metaKey || event.ctrlKey;
      const altOnly = event.altKey && !mod;

      if (event.key === 'F2' || (mod && event.key === '/') || (event.key === '/' && !mod && !event.altKey && !isEditableTarget(target) && !overlayOpen)) {
        event.preventDefault();
        focusAndSelect(cfg.searchInputRef.current);

        return;
      }

      if (overlayOpen) {
        return;
      }

      if (event.key === 'F9' || (mod && event.key === 'Enter')) {
        event.preventDefault();
        cfg.onCheckout();

        return;
      }

      if (event.shiftKey && !mod && !event.altKey && event.key === 'Enter') {
        const inSearch = target instanceof HTMLInputElement && target.dataset.posSearch === 'true';

        if (!inSearch || !cfg.catalogNavRef.current?.hasSearchText()) {
          event.preventDefault();
          cfg.onCheckout();

          return;
        }
      }

      if (event.key === 'F4' || (altOnly && event.code === 'KeyP')) {
        event.preventDefault();
        focusAndSelect(cfg.tenderInputRef.current);

        return;
      }

      if (event.key === 'F6' || (altOnly && event.code === 'KeyD')) {
        event.preventDefault();

        if (cfg.discountInputRef.current) {
          focusAndSelect(cfg.discountInputRef.current);
        } else {
          cfg.onFocusDiscountMissing();
        }

        return;
      }

      if (altOnly && event.code === 'KeyC') {
        event.preventDefault();
        focusById(cfg.customerInputId);

        return;
      }

      if (event.key === 'F7' || (altOnly && event.code === 'KeyM')) {
        event.preventDefault();
        cfg.onToggleSaleType();

        return;
      }

      if (altOnly && event.code === 'KeyX') {
        event.preventDefault();
        cfg.onClearCart();

        return;
      }

      if (event.key === 'Escape' && target instanceof HTMLElement && isEditableTarget(target)) {
        if (!(target instanceof HTMLInputElement && target.dataset.posSearch === 'true')) {
          event.preventDefault();
          focusAndSelect(cfg.searchInputRef.current);

          return;
        }
      }

      if (isEditableTarget(target) || mod || event.altKey) {
        return;
      }

      const arrowDir = ARROW_TO_DIR[event.key];

      if (arrowDir) {
        event.preventDefault();
        cfg.catalogNavRef.current?.move(arrowDir);

        return;
      }

      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        cfg.onAdjustLastQty(1);

        return;
      }

      if (event.key === '-') {
        event.preventDefault();
        cfg.onAdjustLastQty(-1);

        return;
      }

      const isButtonLike = target instanceof HTMLElement && Boolean(target.closest('button, a, [role="button"], [role="radio"]'));

      if (event.key === 'Enter' && !isButtonLike) {
        event.preventDefault();
        cfg.catalogNavRef.current?.addHighlighted();

        return;
      }

      if (PRINTABLE_TYPE_RE.test(event.key)) {
        event.preventDefault();
        cfg.catalogNavRef.current?.typeChar(event.key);
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
}
