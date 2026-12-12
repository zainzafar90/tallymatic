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
  permissions?: Record<string, string[]>;
}

export function hasSessionPermission(
  session: SessionResponse | null | undefined,
  resourceKey: string,
  action: string
): boolean {
  if (!session || !session.authenticated) {
    return false;
  }

  if (session.isOrgAdmin || session.actorRole === 'owner') {
    return true;
  }

  if (!session.permissions) {
    return false;
  }

  const actions = session.permissions[resourceKey] ?? [];

  return actions.includes(action) || (action === 'create' && actions.includes('add'));
}

export function canViewPurchaseAmounts(session: SessionResponse | null | undefined) {
  return Boolean(session?.canViewCost) && hasSessionPermission(session, 'cost_visibility', 'view');
}

export function hasAnySessionPermission(
  session: SessionResponse | null | undefined,
  resourceKeys: readonly string[],
  action = 'view'
): boolean {
  return resourceKeys.some((key) => hasSessionPermission(session, key, action));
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
