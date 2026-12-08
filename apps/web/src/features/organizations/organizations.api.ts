import { requestJson } from '../../app/http-client';

export interface AccessibleOrganizationDto {
  id: string;
  name: string;
  slug: string;
  baseCurrency: string;
  roleName: string;
  isOrgAdmin: boolean;
  isActive: boolean;
}

export function fetchUserOrganizations(): Promise<{ organizations: AccessibleOrganizationDto[] }> {
  return requestJson<{ organizations: AccessibleOrganizationDto[] }>('/api/session/organizations');
}

export function switchActiveOrganization(organizationId: string): Promise<{ ok: boolean; organizationId: string }> {
  return requestJson<{ ok: boolean; organizationId: string }>('/api/session/active-organization', {
    method: 'POST',
    body: JSON.stringify({ organizationId }),
  });
}
