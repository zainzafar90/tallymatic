import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import type { TallymaticDb } from '@tallymatic/db';
import { NotFoundError } from '../../infra/errors.js';
import { todayIsoDate, type ApiEnv } from '../../infra/tenant-context.js';
import { getKhataOverview } from './khata-overview.query.js';
import { getKhataOverviewSlim } from './khata-paginated.query.js';
import { getPublicKhataByToken } from './public-khata.query.js';

export function createKhataRoutes(db: TallymaticDb, adminDb: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/khata/overview',
      tags: ['Khata & Multi-Division'],
      responses: {
        200: { description: 'Complete Easy Khata party, invoice, division, and shelf-warranty summary' },
      },
    }),
    async (c) => {
      const q = c.req.query();
      const actor = {
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        permissions: c.get('permissions'),
      };
      const lim = q.limit ? Number(q.limit) : undefined;
      const off = q.offset ? Number(q.offset) : undefined;
      const useSlim = lim !== undefined || q.slim === '1' || Boolean(q.q?.trim());
      const overview = useSlim
        ? await getKhataOverviewSlim(db, c.get('organizationId'), todayIsoDate(), { limit: Number.isFinite(lim) ? lim : 50, offset: Number.isFinite(off) ? off : 0, q: q.q, slim: q.slim === '1' }, actor)
        : await getKhataOverview(db, c.get('organizationId'), todayIsoDate(), actor);

      return c.json(overview);
    }
  );

  router.get('/api/public/khata/:token', async (c) => {
    const token = c.req.param('token');
    const result = await getPublicKhataByToken(adminDb, db, token);

    if (!result) {
      throw new NotFoundError('Khata link not found');
    }

    c.header('Cache-Control', 'no-store');

    return c.json(result);
  });

  return router;
}
