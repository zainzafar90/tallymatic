import { buildWhatsAppShareUrl } from '../../app/whatsapp-share';

export interface DocShareInput {
  heading: string;
  partyName: string;
  total: string;
  phone: string | null | undefined;
}

export function buildDocShareUrl(input: DocShareInput): string {
  const message = [input.heading, input.partyName, input.total].filter(Boolean).join('\n');

  return buildWhatsAppShareUrl(input.phone, message);
}
