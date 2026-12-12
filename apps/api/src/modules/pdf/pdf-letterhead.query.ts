import { eq } from 'drizzle-orm';
import { organizations, orgSmartSettings, type TezAccountTx } from '@tezaccount/db';
import { normalizeSmartPreferences } from '../platform/smart-settings.service.js';
import type { OrgLetterhead } from './pdf-core.helper.js';

export async function loadOrgLetterheadTx(tx: TezAccountTx, organizationId: string): Promise<OrgLetterhead> {
  const [row] = await tx
    .select({ org: organizations, preferences: orgSmartSettings.preferencesJson })
    .from(organizations)
    .leftJoin(orgSmartSettings, eq(orgSmartSettings.organizationId, organizations.id))
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const org = row?.org;

  return {
    name: org?.name ?? 'TezAccount', legalName: org?.legalName ?? '', ntn: org?.ntn ?? '', stn: org?.stn ?? '',
    phone: org?.phone ?? '', email: org?.email ?? '', address: org?.address ?? '',
    currency: org?.baseCurrency ?? 'PKR', fiscalMode: org?.fiscalMode ?? 'off', fbrPosId: org?.fbrPosId ?? '',
    dateFormat: normalizeSmartPreferences(row?.preferences ?? undefined).dateFormat,
  };
}
