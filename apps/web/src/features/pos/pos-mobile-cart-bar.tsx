import { useEffect, useState } from 'react';
import { ShoppingCart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';

export interface PosMobileCartBarProps {
  cartCount: number;
  cartTotal: number;
  currencyPrefix: string;
}

export function PosMobileCartBar({ cartCount, cartTotal, currencyPrefix }: PosMobileCartBarProps) {
  const { t } = useTranslation('pos');
  const [isCartInView, setIsCartInView] = useState(false);

  useEffect(() => {
    if (cartCount === 0 || typeof IntersectionObserver === 'undefined') {
      setIsCartInView(false);

      return;
    }

    const target = document.getElementById('pos-cart');

    if (!target) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => setIsCartInView(Boolean(entries[0]?.isIntersecting)),
      { threshold: 0.15 }
    );

    observer.observe(target);

    return () => observer.disconnect();
  }, [cartCount]);

  if (cartCount === 0 || isCartInView) {
    return null;
  }

  function handleScrollToCart() {
    document.getElementById('pos-cart')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <button
      type="button"
      data-pos-mobile-bar="true"
      onClick={handleScrollToCart}
      className="fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 flex h-12 cursor-pointer items-center justify-between rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white shadow-lg shadow-emerald-600/25 transition-colors hover:bg-emerald-500 active:scale-[0.98] lg:hidden"
    >
      <span className="flex items-center gap-2">
        <ShoppingCart className="size-4 shrink-0" />
        <span>{t('cart.viewCartCount', { count: cartCount })}</span>
      </span>
      <span className="font-mono-num text-sm font-extrabold" dir="ltr">
        {formatDisplayCurrency(cartTotal, currencyPrefix)}
      </span>
    </button>
  );
}
