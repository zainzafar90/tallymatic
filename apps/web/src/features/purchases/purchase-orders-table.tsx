import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DocumentReviewButton } from '../governance/document-review';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { SortableHeader, type SortDir } from '../../components/ui/sortable-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { TableContainer } from '../../components/ui/table-container';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { DocumentPrintButton } from '../settings/document-print-button';
import { GoodsReceiptDrawer } from './goods-receipt-drawer';
import { canBillOrderDirectly, formatPurchaseAmount } from './supplier-bill-rows';
import type { PurchaseOrderDto, PurchasesOverviewDto } from './purchases.types';

export interface PurchaseOrdersTableProps {
  orders: PurchasesOverviewDto['purchaseOrders'];
  currencyPrefix: string;
  hideCost?: boolean;
  sortBy?: string;
  sortDir?: SortDir;
  onSort?: (key: string) => void;
  onConvertToBill?: (po: PurchaseOrderDto) => void;
}

export function PurchaseOrdersTable({
  orders,
  currencyPrefix,
  hideCost = false,
  sortBy,
  sortDir = 'desc',
  onSort,
  onConvertToBill,
}: PurchaseOrdersTableProps) {
  const { t } = useTranslation(['purchases', 'common']);

  const [selectedId, setSelectedId] = useState('');
  const { data: session } = useSessionQuery();
  const selected = orders.find(order => order.id === selectedId);
  const canView = hasSessionPermission(session, 'grn', 'view');
  const canPrint = !hideCost && hasSessionPermission(session, 'purchase_orders', 'print');
  const canReceive = !hideCost && hasSessionPermission(session, 'grn', 'add');
  const canVoid = !hideCost && hasSessionPermission(session, 'grn', 'void');

  return (
    <>
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              {onSort ? (
                <>
                  <SortableHeader label={t('orders.columns.number')} sortKey="number" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
                  <SortableHeader label={t('common:fields.supplier')} sortKey="supplier" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
                  <SortableHeader label={t('orders.columns.orderDate')} sortKey="date" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
                  <th className="px-4 py-3 text-end">{t('orders.columns.orderedBilled')}</th>
                  {hideCost ? (
                    <th className="px-4 py-3 text-end">{t('common:fields.total')}</th>
                  ) : (
                    <SortableHeader label={t('common:fields.total')} sortKey="total" activeSortBy={sortBy} activeSortDir={sortDir} align="end" onSort={onSort} />
                  )}
                  <SortableHeader label={t('common:fields.status')} sortKey="status" activeSortBy={sortBy} activeSortDir={sortDir} onSort={onSort} />
                </>
              ) : (
                <>
                  <th className="px-4 py-3 text-start">{t('orders.columns.number')}</th>
                  <th className="px-4 py-3 text-start">{t('common:fields.supplier')}</th>
                  <th className="px-4 py-3 text-start">{t('orders.columns.orderDate')}</th>
                  <th className="px-4 py-3 text-end">{t('orders.columns.orderedBilled')}</th>
                  <th className="px-4 py-3 text-end">{t('common:fields.total')}</th>
                  <th className="px-4 py-3 text-start">{t('common:fields.status')}</th>
                </>
              )}
              <th className="px-4 py-3 text-end">{t('orders.columns.action')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {orders.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  {t('orders.empty')}
                </td>
              </tr>
            ) : (
              orders.map((po) => {
                const orderedQty = po.lines.reduce((s, l) => s + l.qtyOrdered, 0);
                const billedQty = po.lines.reduce((s, l) => s + l.qtyBilled, 0);
                const receivedQty = po.lines.reduce((s, l) => s + l.qtyReceived, 0);
                const open = po.status === 'approved' || po.status === 'partially_fulfilled';
                const unbilled = po.lines.some(l => l.qtyReceived > l.qtyBilled);
                const canBill = canBillOrderDirectly(po);
                const goods = canView && po.lines.some(l => l.isStock) && (receivedQty > 0 || (open && canReceive));

                return (
                  <tr key={po.id}>
                    <td className="px-4 py-3 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                      <div>{po.poNumber}</div>
                      {po.notes && (
                        <p className="mt-0.5 max-w-[220px] truncate font-sans text-[11px] font-normal text-zinc-500 dark:text-zinc-400" title={po.notes}>
                          {po.notes}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">{po.supplierName}</td>
                    <td className="px-4 py-3 font-mono-num text-xs text-zinc-500 dark:text-zinc-400"><DateText value={po.orderDate} /></td>
                    <td className="px-4 py-3 text-end font-mono-num text-xs text-zinc-600 dark:text-zinc-300">
                      <span dir="ltr">{Number(orderedQty.toFixed(4))} / {Number(receivedQty.toFixed(4))} / {Number(billedQty.toFixed(4))}</span>
                    </td>
                    <td className="px-4 py-3 text-end font-mono-num font-semibold">{hideCost ? 'Hidden' : formatPurchaseAmount(po.total, po.currencyCode, currencyPrefix)}</td>
                    <td className="px-4 py-3"><StatusBadge status={po.status} /></td>
                    <td className="px-4 py-3 text-end">
                      <div className="flex flex-wrap justify-end gap-2">
                        {canPrint && <DocumentPrintButton template="purchaseOrderTemplate" id={po.id} number={po.poNumber} />}
                        {!hideCost && <DocumentReviewButton id={po.id} status={po.status} type="PO" />}
                        {goods && (
                          <Button size="xs" variant={unbilled ? 'primary' : 'outline'} onClick={() => setSelectedId(po.id)}>
                            {receivedQty ? t('goods.view') : t('goods.receive')}
                          </Button>
                        )}
                        {canBill && onConvertToBill && (
                          <Button size="xs" variant="outline" onClick={() => onConvertToBill(po)}>
                            <span>{t('actions.convertToBill')}</span>
                            <ArrowRight className="size-3 rtl:rotate-180" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </TableContainer>
      {selected && canView && (
        <GoodsReceiptDrawer order={selected} canReceive={canReceive} canVoid={canVoid}
          canPrint={hasSessionPermission(session, 'grn', 'print')} canBill={Boolean(onConvertToBill)} onClose={() => setSelectedId('')} />
      )}
    </>
  );
}
