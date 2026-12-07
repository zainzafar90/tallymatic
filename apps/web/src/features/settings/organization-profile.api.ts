import type { FiscalMode, UpdateOrganizationProfileInput } from '@tallymatic/shared';
import { requestJson } from '../../app/http-client';

export interface OrganizationProfileDto {
  id: string;
  name: string;
  slug: string;
  legalName: string;
  ntn: string;
  stn: string;
  address: string;
  phone: string;
  email: string;
  logoUrl: string;
  baseCurrency: string;
  timezone: string;
  fiscalYearEndMmdd: string;
  fiscalMode: FiscalMode;
  fbrPosId: string;
  businessUnitLabel: string;
}

export function fetchOrganizationProfile(): Promise<OrganizationProfileDto> {
  return requestJson<OrganizationProfileDto>('/api/settings/organization');
}

export function patchOrganizationProfile(payload: UpdateOrganizationProfileInput) {
  return requestJson<{ ok: boolean; organization: OrganizationProfileDto }>('/api/settings/organization', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}
