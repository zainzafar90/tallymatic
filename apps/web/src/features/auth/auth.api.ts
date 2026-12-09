import { ApiHttpError, requestJson } from '../../app/http-client';

export interface SessionResponse {
  authenticated: boolean;
  hasOrganization: boolean;
  devMode: boolean;
  user: { id: string; email: string; name: string };
  organization: {
    id: string;
    name: string;
    slug: string;
    legalName?: string;
    ntn?: string;
    stn?: string;
    address?: string;
    phone?: string;
    baseCurrency: string;
    fiscalMode: string;
    fbrPosId?: string;
    businessUnitLabel: string;
  } | null;
  actorRole: string | null;
  isOrgAdmin?: boolean;
  canOverrideWarranty: boolean;
  canViewCost?: boolean;
}

export async function fetchSession(): Promise<SessionResponse | null> {
  try {
    return await requestJson<SessionResponse>('/api/session');
  } catch (error) {
    if (error instanceof ApiHttpError && error.status === 401) {
      return null;
    }

    throw error;
  }
}

export function signInWithEmail(payload: { email: string; password: string }) {
  return requestJson<{ user: { id: string; email: string; name: string } }>('/api/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function signUpWithEmail(payload: { name: string; email: string; password: string }) {
  return requestJson<{ user: { id: string; email: string; name: string } }>('/api/auth/sign-up/email', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function signOutSession() {
  return requestJson<{ success?: boolean }>('/api/auth/sign-out', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function onboardOrganization(payload: { name: string; locale?: 'en' | 'roman'; shopType?: string }) {
  return requestJson<{ ok: boolean; organization: { id: string; name: string } }>(
    '/api/onboarding/organization',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}
