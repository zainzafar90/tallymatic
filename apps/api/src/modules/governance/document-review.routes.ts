import { createRoute, OpenAPIHono } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { reviewCommand, reviewParams } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import type { ApiEnv } from '../../infra/tenant-context.js';
import { documentReview } from './document-review.query.js';
import { decideDocument } from './document-review.service.js';

export function createDocumentReviewRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();
  const path = '/api/document-reviews/{type}/{id}';

  router.openapi(createRoute({
    method: 'get', path, tags: ['Orders'], request: { params: reviewParams },
    responses: { 200: { description: 'Original document awaiting review or decision' } },
  }), async c => c.json(await documentReview(db, c.var, c.req.valid('param'))));
  router.openapi(createRoute({
    method: 'post', path, tags: ['Orders'],
    request: { params: reviewParams, body: { required: true, content: { 'application/json': { schema: reviewCommand } } } },
    responses: { 200: { description: 'Record a review decision or Customer acceptance' } },
  }), async c => {
    const key = c.req.header('Idempotency-Key')?.trim();

    if (!key || key.length > 120) {
      throw new DomainError('Supply a valid Idempotency-Key', 400, 'INVALID_REVIEW_KEY');
    }

    return c.json(await decideDocument(db, c.var, c.req.valid('param'), c.req.valid('json'), key));
  });

  return router;
}
