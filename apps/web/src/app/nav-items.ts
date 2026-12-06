import {
  BookOpen,
  FileBarChart2,
  Globe,
  Landmark,
  ReceiptText,
  Scale,
  ShieldCheck,
  ShoppingBag,
  Users,
  Wallet,
  Warehouse,
  type LucideIcon,
} from 'lucide-react';
import type { LocaleDictionary } from './i18n';

export type AppSection =
  | 'khata'
  | 'pos'
  | 'purchases'
  | 'banking'
  | 'masters'
  | 'warranty'
  | 'warehouses'
  | 'accounting'
  | 'tax'
  | 'fx'
  | 'governance'
  | 'reports';

export interface NavGroupItem {
  id: AppSection;
  label: (t: LocaleDictionary) => string;
  jumpLabel: string;
  icon: LucideIcon;
  showRiskBadge?: boolean;
}

export const SIDEBAR_NAV_GROUPS: Array<{ heading: string; items: NavGroupItem[] }> = [
  {
    heading: 'Daily Counter',
    items: [
      { id: 'khata', label: (t) => t.navKhata, jumpLabel: 'Khata / Counter — Party Ledger & Tranches', icon: Wallet },
      { id: 'pos', label: () => 'POS Counter', jumpLabel: 'Offline-Capable Thermal POS Counter', icon: ReceiptText },
      { id: 'purchases', label: (t) => t.navPurchases, jumpLabel: 'Purchases & Supplier Khata — POs, Bills & WHT', icon: ShoppingBag },
      { id: 'banking', label: (t) => t.navBanking, jumpLabel: 'Banking & Treasury — Cashboxes, PDCs & Contra', icon: Landmark },
      { id: 'masters', label: (t) => t.navMasters, jumpLabel: 'Master Directory — Parties, Products & Divisions', icon: Users },
    ],
  },
  {
    heading: 'Stock & Protection',
    items: [
      { id: 'warranty', label: (t) => t.navWarranty, jumpLabel: 'Shelf-Warranty Lots & Supplier RMA Board', icon: ShieldCheck, showRiskBadge: true },
      { id: 'warehouses', label: () => 'Warehouses & UOM', jumpLabel: 'Multi-Warehouse Transfers, Multi-UOM & Labels', icon: Warehouse },
    ],
  },
  {
    heading: 'Accounting, Tax & Governance',
    items: [
      { id: 'accounting', label: (t) => t.navAccounting, jumpLabel: 'General Ledger — Trial Balance, P&L & JVs', icon: BookOpen },
      { id: 'tax', label: () => 'Tax & FBR IRIS', jumpLabel: 'Tax Compliance — GST, WHT & IRIS Annex H1/J', icon: Scale },
      { id: 'fx', label: () => 'Multi-Currency FX', jumpLabel: '148-Currency FX Rates & Period-End FXR', icon: Globe },
      { id: 'governance', label: () => 'RBAC & Governance', jumpLabel: '124-Scope RBAC, Lock Policies, Approvals & Tasks', icon: ShieldCheck },
      { id: 'reports', label: (t) => t.navReports, jumpLabel: 'Reports Center — 413 Presets Across 23 SQL Engines', icon: FileBarChart2 },
    ],
  },
];

const VALID_SECTIONS = new Set<string>(SIDEBAR_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id)));

export function normalizeAppSection(raw: string): AppSection {
  return VALID_SECTIONS.has(raw) ? (raw as AppSection) : 'khata';
}
