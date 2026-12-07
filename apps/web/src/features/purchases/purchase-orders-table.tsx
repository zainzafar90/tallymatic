import { formatCurrency } from '../../app/format-currency';
import { DateText } from '../../components/ui/date-text';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import type { PurchasesOverviewDto } from './purchases.types';

export interface PurchaseOrdersTableProps {
  orders: PurchasesOverviewDto['purchaseOrders'];
  currencyPrefix: string;
}

export function PurchaseOrdersTable({ orders, currencyPrefix }: PurchaseOrdersTableProps) {
  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
        <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-3 text-start">PO #</th>
            <th className="px-4 py-3 text-start">Supplier</th>
            <th className="px-4 py-3 text-start">Order Date</th>
            <th className="px-4 py-3 text-end">Lines</th>
            <th className="px-4 py-3 text-end">Total</th>
            <th className="px-4 py-3 text-start">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {orders.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                No purchase orders created yet.
              </td>
            </tr>
          ) : (
            orders.map((po) => (
              <tr key={po.id}>
                <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">{po.poNumber}</td>
                <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{po.supplierName}</td>
                <td className="px-4 py-3 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={po.orderDate} /></td>
                <td className="px-4 py-3 text-end font-mono-num text-xs">{po.lines.length}</td>
                <td className="px-4 py-3 text-end font-mono-num font-semibold">{formatCurrency(po.total, currencyPrefix)}</td>
                <td className="px-4 py-3"><StatusBadge status={po.status} /></td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </TableContainer>
  );
}
