import { requestJson } from '../../app/http-client';
import type { CustomerKhataView } from '../khata/khata.types';

export interface PublicKhataResponse {
  shopName: string;
  currency: string;
  party: CustomerKhataView;
}

export function fetchPublicKhata(token: string): Promise<PublicKhataResponse> {
  return requestJson<PublicKhataResponse>(`/api/public/khata/${encodeURIComponent(token)}`);
}
