import { isMoneyInput, type ReceiptRoute, type ReceivePlan } from './receive-payment-plan';
import type { ReceiveFormValues } from './receive-payment-request';

export interface ReceiveReadiness {
  values: ReceiveFormValues;
  plan: ReceivePlan;
  route: ReceiptRoute;
  keepAdvance: boolean;
}

function isChequeComplete(values: ReceiveFormValues): boolean {
  return values.chequeNo.trim().length >= 2 && values.chequeBank.trim().length >= 2 && values.bankCode !== '';
}

function isWhtValid(wht: string): boolean {
  return wht.trim() === '' || isMoneyInput(wht);
}

export function isReceiveReady({ values, plan, route, keepAdvance }: ReceiveReadiness): boolean {
  const base = values.customerId !== '' && isMoneyInput(values.amount) && Number(values.amount) > 0;

  if (!base || !isWhtValid(values.wht)) {
    return false;
  }

  if (values.method !== 'cash' && values.bankCode === '') {
    return false;
  }

  if (values.method === 'cheque' && !isChequeComplete(values)) {
    return false;
  }

  if (route === 'pdc') {
    return true;
  }

  return !plan.picksExceedAmount && (plan.surplusMinor === 0n || keepAdvance);
}
