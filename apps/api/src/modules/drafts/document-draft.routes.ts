import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { DOCUMENT_DRAFT_RESOURCES, type DocumentDraftKind, documentDraftKindSchema, saveDocumentDraftSchema } from '@tezaccount/shared';
import { DomainError, ForbiddenError } from '../../infra/errors.js';
import { assertPermissionOrRole, type ApiEnv } from '../../infra/tenant-context.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { getDocumentDraft, listDocumentDrafts, removeDocumentDraftTx, saveDocumentDraft } from './document-draft.service.js';

const params = z.object({ kind: documentDraftKindSchema });
const item = params.extend({ id: z.string().uuid() });
const path = '/api/drafts/{kind}';
const tags = ['Drafts'];

async function authorize(db: TezAccountDb, actor: ApiEnv['Variables'], kind: DocumentDraftKind) {
  const resource = DOCUMENT_DRAFT_RESOURCES[kind];

  if (['bill', 'goods_receipt', 'payment'].includes(kind)) {
    const hidden = await withTenantTx(db, actor.organizationId, tx => isCostHiddenForActorTx(
      tx, actor.organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin
    ), { accessMode: 'read only' });

    if (hidden) {
      throw new ForbiddenError('Purchase drafts require cost visibility');
    }
  }

  if (kind === 'transfer') {
    return assertPermissionOrRole(actor.permissions, actor.isOrgAdmin, actor.actorRole, resource, 'add', 'owner', 'manager');
  }

  assertPermissionOrRole(actor.permissions, actor.isOrgAdmin, actor.actorRole, resource, 'add', 'owner', 'manager', 'clerk');
}

export function createDocumentDraftRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.openapi(createRoute({
    method: 'get', path, tags,
    request: { params, query: z.object({ offset: z.coerce.number().int().nonnegative().default(0) }) },
    responses: { 200: { description: 'Saved drafts and templates for the current user' } },
  }), async c => {
    const { kind } = c.req.valid('param');

    await authorize(db, c.var, kind);

    return c.json(await listDocumentDrafts(db, c.var, kind, c.req.valid('query').offset));
  });

  router.openapi(createRoute({
    method: 'get', path: path + '/{id}', tags, request: { params: item },
    responses: { 200: { description: 'Resume a saved draft or copy a template' } },
  }), async c => {
    const { kind, id } = c.req.valid('param');

    await authorize(db, c.var, kind);
    c.header('Cache-Control', 'no-store');

    return c.json(await getDocumentDraft(db, c.var, kind, id));
  });

  router.openapi(createRoute({
    method: 'post', path, tags,
    request: { params, body: { content: { 'application/json': { schema: saveDocumentDraftSchema } } } },
    responses: { 200: { description: 'Save unposted work' } },
  }), async c => {
    const { kind } = c.req.valid('param');
    const input = c.req.valid('json');

    await authorize(db, c.var, kind);

    if (kind !== input.payload.kind) {
      throw new DomainError('Draft type mismatch');
    }

    return c.json(await saveDocumentDraft(db, c.var, input));
  });

  router.openapi(createRoute({
    method: 'delete', path: path + '/{id}', tags,
    request: { params: item, query: z.object({ revision: z.coerce.number().int().positive() }) },
    responses: { 200: { description: 'Delete one saved revision' } },
  }), async c => {
    const { kind, id } = c.req.valid('param');
    const { revision } = c.req.valid('query');

    await authorize(db, c.var, kind);

    await withTenantTx(db, c.var.organizationId, tx => removeDocumentDraftTx(tx, c.var, kind, { id, revision }));

    return c.json({ id });
  });

  return router;
}
