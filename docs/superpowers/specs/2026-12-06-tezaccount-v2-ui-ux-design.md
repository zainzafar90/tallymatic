# TezAccount v2 UI/UX Design Spec

**Date:** 2026-12-06
**Status:** Approved by user

## 1. Design Direction
Unite **legacy TezAccount's Tailwind Catalyst visual language** (zinc outer canvas, elevated white/dark rounded desktop sheet, hairline `<Divider />` metrics, tactile beveled buttons, crisp badges, `@headlessui/react` accessible menus/dialogs, `sonner` toasts, Light + Dark mode) with **Pakistani mobile-first Khata ergonomics** (Easy Khata / DigiKhata thumb-zone workflows) while remaining 100% industry-agnostic for multi-tenant SaaS commercialization.

## 2. Visual System (Catalyst on Tailwind v4 + React 19)
- **Surfaces:**
  - Outer shell: `bg-white max-lg:flex-col lg:bg-zinc-100 dark:bg-zinc-900 dark:lg:bg-zinc-950`
  - Elevated desktop sheet: `lg:rounded-lg lg:bg-white lg:p-10 lg:shadow-sm lg:ring-1 lg:ring-zinc-950/5 dark:lg:bg-zinc-900 dark:lg:ring-white/10`
  - Hairline dividers (`border-zinc-950/10 dark:border-white/10`) for KPI strips instead of cluttered boxed grids.
- **Typography:** `Inter` (`font-feature-settings: 'ss01'`) + `tabular-nums` (`font-mono-num`) for all currency/ledger figures. Mobile-larger sizing (`text-3xl/8 sm:text-2xl/8`, body `text-base/7 sm:text-sm/6`, inputs `>= 16px` on mobile to prevent iOS Safari zoom).
- **Ledger Semantics:** Emerald (`You'll Get / Lena Hai / Paid`), Rose (`You'll Give / Expired / Overdue`), Amber (`Shelf-Warranty ≤7d / Pending Clearing`), Zinc (`Primary / Neutral`).
- **Motion (`emil-design-eng`):**
  - `⌘K` Command Palette: 0ms instant (never animated).
  - Buttons: `transition-transform duration-150 ease-out active:scale-[0.97]`.
  - `SheetDialog`: centered modal with `scale(0.96)` + opacity on desktop; bottom sheet with `cubic-bezier(0.32, 0.72, 0, 1)` slide-up on mobile.
  - `sonner` toasts for transaction feedback; `prefers-reduced-motion` respected.

## 3. Adaptive Hybrid Responsive Architecture
- **Desktop (`>= 1024px / lg`):** Legacy TezAccount `SidebarLayout` (`w-64` fixed sidebar with Org/Branch header + `FBR: OFF` badge, grouped nav for Khata, Shelf-Warranty & RMA, General Ledger & Division Cashbox, Reports Center 413; footer account dropdown with Light/Dark theme, 3-mode locale, `⌘K`, and `/docs`). Khata renders clean Master-Detail.
- **Mobile (`< 1024px`):**
  - Compact top bar (`Org`, 1-tap locale cycle, Light/Dark toggle, sidebar drawer button).
  - Pinned 4-tab bottom bar (`Khata`, `Stock/RMA`, `Ledger`, `Reports`, 48px touch targets, safe-area inset).
  - **WhatsApp-style Khata flow:** Full-screen Party List → tap party pushes Full-Screen Party Ledger (`← Back`, open balances by division, bills/receipts/claims, WhatsApp & Live Link) with a **pinned bottom 2-button thumb bar** (`Got Payment` in emerald + `New Bill` in dark zinc, opening slide-up bottom sheets) and quick `Claim` button.

## 4. 3-Mode Tenant Locale (`en` | `roman` | `ur`)
- `en`: Clean international SaaS English (`You'll Get`, `Got Payment`, `PKR 15,000.00`).
- `roman`: Pakistani counter hybrid (`You'll Get · Lena Hai`, `Got Payment · Wasooli`, `New Bill · Udhaar`, `Rs. 15,000.00`).
- `ur`: Full Urdu RTL (`لینا ہے`, `وصولی`, `نیا مشترکہ بل`, `روپے 15,000.00`) setting `<html dir="rtl" lang="ur">` and using logical CSS spacing (`ps-*`, `pe-*`, `ms-*`, `me-*`).

## 5. Engineering Standards
- Target ~200 lines per source file with a **220-line (+10%)** hard ceiling enforced by `scripts/check-standards.mjs`, `kebab-case` filenames, feature-colocated frontend modules, shared Catalyst primitives in `apps/web/src/components/ui/`, zero `any`, zero `console.log`.
