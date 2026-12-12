import { and, ilike, or, sql } from 'drizzle-orm';
import type { customers, suppliers } from '@tezaccount/db';
import { escapeLikeToken } from '../../infra/pagination.helper.js';

export function partySearchSql(party: typeof customers | typeof suppliers, q = '') {
  const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean);

  return and(...tokens.map((token) => {
    const match = `%${escapeLikeToken(token)}%`;

    return or(
      sql`${party.searchText} LIKE ${match}`,
      ilike(party.contactName, match),
      ilike(party.mobile, match),
      ilike(party.email, match)
    );
  }));
}
