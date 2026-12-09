import type { TFunction } from 'i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { buildWhatsAppShareUrl } from '../../app/whatsapp-share';

export interface ReminderInput {
  name: string;
  org: string;
  netBalance: number;
  currencyPrefix: string;
  phone: string;
}

export function canRemind(netBalance: number): boolean {
  return netBalance > 0;
}

export function buildReminderMessage(t: TFunction<'ledger'>, input: ReminderInput): string {
  return t('reminder.message', {
    name: input.name,
    org: input.org,
    amount: formatDisplayCurrency(input.netBalance, input.currencyPrefix),
  });
}

export function buildReminderUrl(input: ReminderInput, message: string): string {
  return buildWhatsAppShareUrl(input.phone, message);
}

export function sendReminder(url: string, open: (url: string, target: string, features: string) => unknown): void {
  open(url, '_blank', 'noopener,noreferrer');
}
