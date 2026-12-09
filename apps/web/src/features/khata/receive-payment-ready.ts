import { isMoneyInput, type ReceiptRoute, type ReceivePlan } from './receive-payment-plan';
import type { ReceiveFormValues } from './receive-payment-request';

export interface ReceiveReadiness {
  values: ReceiveFormValues;
  plan: ReceivePlan;
  route: ReceiptRoute;
  keepAdvance: boolean;
  hasPicks?: boolean;
  splitKnown?: boolean;
}

function isChequeComplete(values: ReceiveFormValues): boolean {
  return values.chequeNo.trim().length >= 2 && values.chequeBank.trim().length >= 2 && values.bankCode !== '';
}

function isWhtValid(wht: string): boolean {
  return wht.trim() === '' || isMoneyInput(wht);
}

function hasWht(wht: string): boolean {
  return wht.trim() !== '' && Number(wht) > 0;
}

export function isReceiveReady({ values, plan, route, keepAdvance, hasPicks = false, splitKnown = true }: ReceiveReadiness): boolean {
  const base = values.customerId !== '' && isMoneyInput(values.amount) && Number(values.amount) > 0;

  if (!base || !splitKnown || !isWhtValid(values.wht)) {
    return false;
  }

  if (values.method !== 'cash' && values.bankCode === '') {
    return false;
  }

  if (values.method === 'cheque' && !isChequeComplete(values)) {
    return false;
  }

  if (route === 'pdc') {
    return !hasPicks && !hasWht(values.wht);
  }

  return !plan.picksExceedAmount && (plan.surplusMinor === 0n || keepAdvance);
}
