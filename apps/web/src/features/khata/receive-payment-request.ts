import type { CreatePdcInput } from '@tezaccount/shared';
import type { RecordTranchePayload } from './khata.api';
import { resolveReceiptRoute, type ReceivePlan, type ReceiptMethod, type SplitMode } from './receive-payment-plan';

export interface ReceiveFormValues {
  customerId: string;
  paymentDate: string;
  amount: string;
  wht: string;
  method: ReceiptMethod;
  bankCode: string;
  chequeNo: string;
  chequeBank: string;
  chequeDate: string;
  notes: string;
  splitMode: SplitMode;
}

export type ReceiveRequest =
  | { route: 'tranche'; body: RecordTranchePayload }
  | { route: 'pdc'; body: CreatePdcInput };

const PAYMENT_MODE: Record<ReceiptMethod, string> = { cash: 'cash', bank: 'bank_transfer', cheque: 'cheque' };

function chequeReference(values: ReceiveFormValues): string | undefined {
  if (values.method !== 'cheque') {
    return undefined;
  }

  return `Cheque ${values.chequeNo.trim()} ${values.chequeBank.trim()}`.trim().slice(0, 120);
}

function buildTrancheBody(values: ReceiveFormValues, plan: ReceivePlan, today: string): RecordTranchePayload {
  const wht = values.wht.trim();
  const hasWht = wht !== '' && Number(wht) > 0;
  const hasBill = plan.allocations.length > 0;

  return {
    customerId: values.customerId,
    paymentDate: values.paymentDate || today,
    amountMajor: values.amount.trim(),
    whtMajor: hasWht ? wht : undefined,
    paymentMode: PAYMENT_MODE[values.method],
    bankAccountCode: values.method === 'cash' ? undefined : values.bankCode,
    allocationMode: values.splitMode,
    invoiceAllocations: hasBill ? plan.allocations : undefined,
    holdAsAdvance: hasBill ? undefined : true,
    reference: chequeReference(values),
    notes: values.notes.trim() || undefined,
  };
}

export function buildReceiveRequest(values: ReceiveFormValues, plan: ReceivePlan, today: string): ReceiveRequest {
  if (resolveReceiptRoute(values.method, values.chequeDate, today) === 'pdc') {
    return {
      route: 'pdc',
      body: {
        direction: 'PDCR',
        partyId: values.customerId,
        bankAccountCode: values.bankCode,
        issuingBankName: values.chequeBank.trim(),
        chequeNumber: values.chequeNo.trim(),
        chequeDate: values.chequeDate,
        depositDate: values.chequeDate,
        amountMajor: values.amount.trim(),
      },
    };
  }

  return { route: 'tranche', body: buildTrancheBody(values, plan, today) };
}
