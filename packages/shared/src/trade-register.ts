export const TRADE_KINDS = {
  sales: ['SI', 'SC', 'SR'],
  purchases: ['VI', 'VC', 'VP', 'VPW'],
} as const;

export const TRADE_SORTS = ['date', 'kind', 'number', 'reference', 'party', 'account', 'status', 'currency', 'total', 'remaining'] as const;

export type TradeArea = keyof typeof TRADE_KINDS;
export type TradeKind = typeof TRADE_KINDS[TradeArea][number];

export interface TradeRow {
  id: string;
  date: string;
  kind: TradeKind;
  number: string;
  reference: string | null;
  party: string;
  account: string;
  status: string;
  currency: string;
  totalMinor: string | null;
  remainingMinor: string | null;
}

export interface TradeRegister {
  rows: TradeRow[];
  count: number;
  kinds: TradeKind[];
  currency: string;
  hideCost: boolean;
}
