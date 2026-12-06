import { eq } from 'drizzle-orm';
import { customers, type TallymaticDb } from '@tallymatic/db';
import { getKhataOverview } from './khata-overview.query.js';

/* Lookup by unguessable live token across tenants via adminDb */
export async function getPublicKhataByToken(
  adminDb: TallymaticDb,
  appDb: TallymaticDb,
  token: string,
  todayIso: string
) {
  const [match] = await adminDb
    .select({ organizationId: customers.organizationId, customerId: customers.id })
    .from(customers)
    .where(eq(customers.liveKhataToken, token))
    .limit(1);

  if (!match) {
    return null;
  }

  const overview = await getKhataOverview(appDb, match.organizationId, todayIso);
  const party = overview.customers.find((item) => item.id === match.customerId);
  if (!party) {
    return null;
  }

  return {
    shopName: overview.org.name,
    currency: overview.org.baseCurrency,
    party,
  };
}
