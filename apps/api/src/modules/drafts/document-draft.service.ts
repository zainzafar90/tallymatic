import { and, desc, eq } from 'drizzle-orm';
import { documentDrafts, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { documentTemplate, documentDraftPayloadSchema, type DocumentDraftPayload, type DocumentDraftRef, type SaveDocumentDraft } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';

type Kind = DocumentDraftPayload['kind'];
interface Owner {
  organizationId: string;
  actorId: string;
}

interface DraftPosting {
  organizationId: string;
  actorId?: string;
  draft?: DocumentDraftRef;
  idempotencyKey?: string;
}

const summary = {
  id: documentDrafts.id,
  name: documentDrafts.name,
  template: documentDrafts.template,
  revision: documentDrafts.revision,
  updatedAt: documentDrafts.updatedAt,
};

function owned(owner: Owner, kind: Kind) {
  return and(eq(documentDrafts.organizationId, owner.organizationId), eq(documentDrafts.actorId, owner.actorId), eq(documentDrafts.kind, kind));
}

function current(owner: Owner, kind: Kind, source: DocumentDraftRef) {
  return and(owned(owner, kind), eq(documentDrafts.id, source.id), eq(documentDrafts.revision, source.revision));
}

function staleDraft() {
  return new StateConflictError('This draft has changed or has already been removed. Reopen the latest version.', 'STALE_DOCUMENT_DRAFT');
}

export function listDocumentDrafts(db: TezAccountDb, owner: Owner, kind: Kind, offset: number) {
  return withTenantTx(db, owner.organizationId, async tx => {
    const drafts = await tx.select(summary).from(documentDrafts).where(owned(owner, kind))
      .orderBy(desc(documentDrafts.updatedAt), desc(documentDrafts.id)).offset(offset).limit(11);

    return { drafts: drafts.slice(0, 10), hasMore: drafts.length > 10 };
  });
}

export function getDocumentDraft(db: TezAccountDb, owner: Owner, kind: Kind, id: string) {
  return withTenantTx(db, owner.organizationId, async tx => {
    const [row] = await tx.select({ ...summary, payload: documentDrafts.payload }).from(documentDrafts)
      .where(and(owned(owner, kind), eq(documentDrafts.id, id)));

    if (!row) {
      throw new NotFoundError('Draft not found');
    }

    return { ...row, payload: documentDraftPayloadSchema.parse(row.payload) };
  });
}

export function saveDocumentDraft(db: TezAccountDb, owner: Owner, input: SaveDocumentDraft) {
  return withTenantTx(db, owner.organizationId, async tx => {
    const { source, template, name } = input;
    const payload = template ? documentTemplate(input.payload) : input.payload;
    const { kind } = payload;
    const [row] = source
      ? await tx.update(documentDrafts).set({ name, payload, updatedAt: new Date(), revision: source.revision + 1 })
          .where(and(current(owner, kind, source), eq(documentDrafts.template, template))).returning(summary)
      : await tx.insert(documentDrafts).values({
          organizationId: owner.organizationId, actorId: owner.actorId, kind, template, name, payload,
        }).returning(summary);

    if (!row) {
      throw staleDraft();
    }

    return row;
  });
}

export async function removeDocumentDraftTx(tx: TezAccountTx, owner: Owner, kind: Kind, source: DocumentDraftRef, posting = false) {
  const [removed] = await tx.delete(documentDrafts)
    .where(and(current(owner, kind, source), posting ? eq(documentDrafts.template, false) : undefined))
    .returning({ id: documentDrafts.id, payload: documentDrafts.payload });

  if (!removed) {
    throw staleDraft();
  }

  return removed;
}

export function draftPostingKey(input: DraftPosting) {
  return input.draft ? 'document-draft-' + input.draft.id : input.idempotencyKey;
}

export function draftFingerprint(input: DraftPosting) {
  return input.draft ? { ...input.draft, actorId: input.actorId } : undefined;
}

export async function consumeDocumentDraftTx(tx: TezAccountTx, input: DraftPosting, kind: Kind) {
  if (!input.draft) {
    return;
  }

  if (!input.actorId) {
    throw new DomainError('Draft owner is required');
  }

  const removed = await removeDocumentDraftTx(tx, { actorId: input.actorId, organizationId: input.organizationId }, kind, input.draft, true);

  return documentDraftPayloadSchema.parse(removed.payload);
}
