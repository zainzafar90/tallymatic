import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { invalidateLedgerQueries, queryKeys } from '../../app/query-keys';
import {
  convertOrderToInvoiceApi,
  convertQuoteToOrderApi,
  createSalesCreditApi,
  createSalesPipelineDocApi,
  dispatchSalesOrderApi,
  fetchSalesPipelineOverview,
} from './sales.api';
import { apiErrorMessage } from '../../app/api-error-message';

export function useSalesPipelineOverview() {
  return useQuery({
    queryKey: queryKeys.salesPipeline,
    queryFn: fetchSalesPipelineOverview,
  });
}

export function useSalesPipelineMutations(onDone: (msg: string) => void, onErr: (msg: string) => void) {
  const { t } = useTranslation('sales');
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
        onDone(t('pipeline.toast.docSaved'));
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
    convertQuote: useMutation({
      mutationFn: convertQuoteToOrderApi,
      onSuccess: () => {
        refresh();
        onDone(t('pipeline.toast.quoteConverted'));
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
    dispatchOrder: useMutation({
      mutationFn: (p: { orderId: string; docDate: string; warehouseId?: string }) =>
        dispatchSalesOrderApi(p.orderId, { docDate: p.docDate, warehouseId: p.warehouseId }),
      onSuccess: () => {
        refresh();
        onDone(t('pipeline.toast.dispatchIssued'));
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
    invoiceOrder: useMutation({
      mutationFn: (p: { orderId: string; invoiceDate: string }) =>
        convertOrderToInvoiceApi(p.orderId, { invoiceDate: p.invoiceDate }),
      onSuccess: () => {
        refresh();
        onDone(t('pipeline.toast.orderInvoiced'));
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
    createCredit: useMutation({
      mutationFn: createSalesCreditApi,
      onSuccess: () => {
        refresh();
        onDone(t('pipeline.toast.creditPosted'));
      },
      onError: (e: Error) => onErr(apiErrorMessage(e)),
    }),
  };
}
