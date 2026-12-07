import { ArrowRight } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { PurchaseOrderDto, PurchasesOverviewDto } from './purchases.types';

export interface PurchaseOrdersTableProps {
  orders: PurchasesOverviewDto['purchaseOrders'];
  currencyPrefix: string;
  onConvertToBill?: (po: PurchaseOrderDto) => void;
}

export function PurchaseOrdersTable({ orders, currencyPrefix, onConvertToBill }: PurchaseOrdersTableProps) {
  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
        <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-3 text-start">Order #</th>
            <th className="px-4 py-3 text-start">Supplier</th>
            <th className="px-4 py-3 text-start">Order Date</th>
            <th className="px-4 py-3 text-end">Ordered / Billed</th>
            <th className="px-4 py-3 text-end">Total</th>
            <th className="px-4 py-3 text-start">Status</th>
            <th className="px-4 py-3 text-end">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {orders.length === 0 ? (
            <tr>
              <td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                No purchase orders created yet.
              </td>
            </tr>
          ) : (
            orders.map((po) => {
              const orderedQty = po.lines.reduce((s, l) => s + l.qtyOrdered, 0);
              const billedQty = po.lines.reduce((s, l) => s + l.qtyBilled, 0);
              const canBill = (po.status === 'approved' || po.status === 'partially_fulfilled') && orderedQty > billedQty;

              return (
                <tr key={po.id}>
                  <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">{po.poNumber}</td>
                  <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{po.supplierName}</td>
                  <td className="px-4 py-3 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={po.orderDate} /></td>
                  <td className="px-4 py-3 text-end font-mono-num text-xs text-zinc-600 dark:text-zinc-300">
                    {billedQty} / {orderedQty}
                  </td>
                  <td className="px-4 py-3 text-end font-mono-num font-semibold">{formatCurrency(po.total, currencyPrefix)}</td>
                  <td className="px-4 py-3"><StatusBadge status={po.status} /></td>
                  <td className="px-4 py-3 text-end">
                    {canBill && onConvertToBill && (
                      <Button size="xs" variant="outline" onClick={() => onConvertToBill(po)}>
                        <span>Convert to Bill</span>
                        <ArrowRight className="size-3" />
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </TableContainer>
  );
}
