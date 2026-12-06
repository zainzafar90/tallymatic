import {
  BookOpen,
  Briefcase,
  Building2,
  ClipboardList,
  Factory,
  FileBarChart2,
  FolderKanban,
  Globe,
  Landmark,
  LayoutDashboard,
  Plug,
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
  | 'dashboard'
  | 'khata'
  | 'sales-pipeline'
  | 'pos'
  | 'purchases'
  | 'banking'
  | 'masters'
  | 'warranty'
  | 'warehouses'
  | 'manufacturing'
  | 'fixed-assets'
  | 'projects-budgets'
  | 'workforce-recurring'
  | 'accounting'
  | 'tax'
  | 'fx'
  | 'governance'
  | 'reports'
  | 'platform';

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
      { id: 'dashboard', label: () => 'Dashboard', jumpLabel: 'Executive KPI Dashboard — Aged AR/AP, Bank & Profit', icon: LayoutDashboard },
      { id: 'khata', label: (t) => t.navKhata, jumpLabel: 'Khata / Counter — Party Ledger & Tranches', icon: Wallet },
      { id: 'sales-pipeline', label: () => 'Quotes & Orders', jumpLabel: 'Sales Pipeline — SQ Quotations, SO Orders, GDN & Credits', icon: ClipboardList },
      { id: 'pos', label: () => 'POS Counter', jumpLabel: 'Offline-Capable Thermal POS Counter', icon: ReceiptText },
      { id: 'purchases', label: (t) => t.navPurchases, jumpLabel: 'Purchases & Supplier Khata — POs, Bills & WHT', icon: ShoppingBag },
      { id: 'banking', label: (t) => t.navBanking, jumpLabel: 'Banking & Treasury — Cashboxes, PDCs & Contra', icon: Landmark },
      { id: 'masters', label: (t) => t.navMasters, jumpLabel: 'Master Directory — Parties, Products & Divisions', icon: Users },
    ],
  },
  {
    heading: 'Stock & Operations',
    items: [
      { id: 'warranty', label: (t) => t.navWarranty, jumpLabel: 'Shelf-Warranty Lots & Supplier RMA Board', icon: ShieldCheck, showRiskBadge: true },
      { id: 'warehouses', label: () => 'Warehouses & UOM', jumpLabel: 'Multi-Warehouse Transfers, Multi-UOM & Labels', icon: Warehouse },
      { id: 'manufacturing', label: () => 'BOM, Landed & LC', jumpLabel: 'Manufacturing BOM/ASM, Landed Costs & Letters of Credit', icon: Factory },
      { id: 'fixed-assets', label: () => 'Fixed Assets', jumpLabel: 'Fixed Assets Register, SLM/WDV Depreciation & Disposals', icon: Building2 },
    ],
  },
  {
    heading: 'Planning & Automation',
    items: [
      { id: 'projects-budgets', label: () => 'Projects & Budgets', jumpLabel: 'Projects P&L & Fiscal Budget Variance', icon: FolderKanban },
      { id: 'workforce-recurring', label: () => 'Workforce & Auto', jumpLabel: 'Sales Targets, Commissions & Recurring Templates', icon: Briefcase },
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
      { id: 'platform', label: () => 'SaaS & Imports', jumpLabel: 'SaaS Plans, Octal CSV Importer & Shopify/WhatsApp Hub', icon: Plug },
    ],
  },
];

const VALID_SECTIONS = new Set<string>(SIDEBAR_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id)));

export function normalizeAppSection(raw: string): AppSection {
  return VALID_SECTIONS.has(raw) ? (raw as AppSection) : 'dashboard';
}
