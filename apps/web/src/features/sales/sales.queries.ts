import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  convertOrderToInvoiceApi,
  convertQuoteToOrderApi,
  createSalesCreditApi,
  createSalesPipelineDocApi,
  dispatchSalesOrderApi,
  fetchSalesPipelineOverview,
} from './sales.api';

export function useSalesPipelineOverview() {
  return useQuery({
    queryKey: queryKeys.salesPipeline,
    queryFn: fetchSalesPipelineOverview,
  });
}

export function useSalesPipelineMutations(onDone: (msg: string) => void, onErr: (msg: string) => void) {
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: queryKeys.salesPipeline });
    invalidateLedgerQueries(qc);
  };

  return {
    createDoc: useMutation({
      mutationFn: createSalesPipelineDocApi,
      onSuccess: () => {
        refresh();
        onDone('Sales document saved');
      },
      onError: (e: Error) => onErr(e.message),
    }),
    convertQuote: useMutation({
      mutationFn: convertQuoteToOrderApi,
      onSuccess: () => {
        refresh();
        onDone('Quotation converted to Sales Order');
      },
      onError: (e: Error) => onErr(e.message),
    }),
    dispatchOrder: useMutation({
      mutationFn: (p: { orderId: string; docDate: string; warehouseId?: string }) =>
        dispatchSalesOrderApi(p.orderId, { docDate: p.docDate, warehouseId: p.warehouseId }),
      onSuccess: () => {
        refresh();
        onDone('GDN Dispatch Note issued');
      },
      onError: (e: Error) => onErr(e.message),
    }),
    invoiceOrder: useMutation({
      mutationFn: (p: { orderId: string; invoiceDate: string }) =>
        convertOrderToInvoiceApi(p.orderId, { invoiceDate: p.invoiceDate }),
      onSuccess: () => {
        refresh();
        onDone('Sales Order invoiced and posted to GL');
      },
      onError: (e: Error) => onErr(e.message),
    }),
    createCredit: useMutation({
      mutationFn: createSalesCreditApi,
      onSuccess: () => {
        refresh();
        onDone('Sales Credit Note (SC) posted');
      },
      onError: (e: Error) => onErr(e.message),
    }),
  };
}
