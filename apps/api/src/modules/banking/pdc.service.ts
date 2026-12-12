import { and, eq } from 'drizzle-orm';
import { pdcMachine, transition } from '@tezaccount/accounting-core';
import {
  accounts,
  auditLogs,
  customers,
  postDatedCheques,
  suppliers,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import type { CreatePdcInput, PdcStatus, DocumentDraftRef, TransitionPdcInput } from '@tezaccount/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { assertPermissionOrRole, todayIsoDate, type ActorRole } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';
import { consumeDocumentDraftTx, draftFingerprint, draftPostingKey } from '../drafts/document-draft.service.js';
import { settleClearedPdcInTx } from './pdc-settlement.js';

export async function createPdc(
  db: TezAccountDb,
  input: CreatePdcInput & { organizationId: string; actorId?: string; idempotencyKey?: string; draft?: DocumentDraftRef }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/banking/pdcs',
      idempotencyKey: draftPostingKey({ draft: input.draft, organizationId, idempotencyKey }),
      requestPayload: { ...payload, draft: draftFingerprint(input) },
      statusCode: 201,
      execute: async () => {
        if (input.draft && input.direction !== 'PDCR') {
          throw new DomainError('Receipt drafts require a receivable cheque');
        }

        await consumeDocumentDraftTx(tx, input, 'receipt');
        await assertDateNotLockedTx(tx, organizationId, actorId, payload.chequeDate);
        const amountMinor = resolveMoneyMinor(payload.amountMinor, payload.amountMajor, 'cheque');

        if (amountMinor <= 0n) {
          throw new DomainError('Cheque amount must be positive', 400, 'INVALID_AMOUNT');
        }

        const [[bankAcct], { baseCurrency }] = await Promise.all([
          tx.select().from(accounts)
            .where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, payload.bankAccountCode)))
            .limit(1),
          resolveOrgBaseCurrencyTx(tx, organizationId),
        ]);

        if (!bankAcct || !bankAcct.isBankOrCash || bankAcct.status !== 'active' || !bankAcct.allowPaymentReceipt) {
          throw new DomainError(`Invalid bank account ${payload.bankAccountCode}`, 400, 'INVALID_BANK_NOMINAL');
        }

        if (bankAcct.currencyCode.toUpperCase() !== baseCurrency) {
          throw new DomainError(`Post-dated cheques require a ${baseCurrency} bank account`, 400, 'FOREIGN_BANK_PDC_UNSUPPORTED');
        }

        const partyType = payload.direction === 'PDCR' ? 'customer' : 'supplier';

        if (partyType === 'customer') {
          const [cust] = await tx
            .select({ id: customers.id })
            .from(customers)
            .where(and(eq(customers.id, payload.partyId), eq(customers.organizationId, organizationId)))
            .limit(1);

          if (!cust) {
            throw new NotFoundError('Customer not found');
          }
        } else {
          const [sup] = await tx
            .select({ id: suppliers.id })
            .from(suppliers)
            .where(and(eq(suppliers.id, payload.partyId), eq(suppliers.organizationId, organizationId)))
            .limit(1);

          if (!sup) {
            throw new NotFoundError('Supplier not found');
          }
        }

        /* Off-ledger until cleared */
        const [pdc] = await tx
          .insert(postDatedCheques)
          .values({
            organizationId,
            direction: payload.direction,
            partyType,
            partyId: payload.partyId,
            bankAccountId: bankAcct.id,
            issuingBankName: payload.issuingBankName,
            chequeNumber: payload.chequeNumber,
            chequeDate: payload.chequeDate,
            depositDate: payload.depositDate,
            amountMinor,
            status: 'received',
          })
          .returning();

        if (!pdc) {
          throw new DomainError('Failed to record PDC', 500, 'PDC_INSERT_FAILED');
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'create',
          entityType: 'post_dated_cheque',
          entityId: pdc.id,
          diffJson: { direction: payload.direction, chequeNumber: payload.chequeNumber, status: 'received' },
        });

        return { id: pdc.id, chequeNumber: pdc.chequeNumber, status: pdc.status };
      },
    });

    return { pdc: result, replayed };
  });
}

export async function transitionPdc(
  db: TezAccountDb,
  input: TransitionPdcInput & {
    organizationId: string;
    pdcId: string;
    actorId?: string;
    actorRole?: ActorRole;
    actorIsOrgAdmin?: boolean;
    actorPermissions?: Record<string, string[]>;
    idempotencyKey?: string;
  }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, pdcId, actorId, actorRole, actorIsOrgAdmin, actorPermissions, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'pdc_transition',
      idempotencyKey,
      requestPayload: { pdcId, ...payload },
      statusCode: 200,
      execute: async () => {
        const [pdc] = await tx
          .select()
          .from(postDatedCheques)
          .where(and(eq(postDatedCheques.id, pdcId), eq(postDatedCheques.organizationId, organizationId)))
          .for('update');

        if (!pdc) {
          throw new NotFoundError('Post-dated cheque not found');
        }

        const pdcResource = pdc.direction === 'PDCR' ? 'pdc_receivable' : 'pdc_payable';
        const pdcAction = payload.event === 'VOID' ? 'void' : 'modify';
        const fallbackRoles: ActorRole[] =
          payload.event === 'CLEAR' || payload.event === 'VOID' ? ['owner', 'manager'] : ['owner', 'manager', 'clerk'];

        assertPermissionOrRole(actorPermissions, actorIsOrgAdmin, actorRole ?? 'owner', pdcResource, pdcAction, ...fallbackRoles);

        let clearedSettlementId: string | null = pdc.clearedSettlementId;
        let settlementVoucherNo: string | null = null;

        if (payload.event === 'CLEAR') {
          transition(pdcMachine, pdc.status as PdcStatus, 'CLEAR', { clearedSettlementId: 'pending' });

          const today = todayIsoDate();
          const clearDate = payload.actionDate ?? today;

          if (clearDate < pdc.chequeDate || clearDate > today) {
            throw new DomainError('Clearing date must be between the cheque date and today', 400, 'PDC_CLEAR_DATE');
          }

          const settled = await settleClearedPdcInTx(tx, {
            organizationId,
            actorId,
            pdc,
            clearDate,
            allocationMode: payload.allocationMode,
          });

          clearedSettlementId = settled.settlementId;
          settlementVoucherNo = settled.voucherNo;
        }

        const nextStatus = transition(pdcMachine, pdc.status as PdcStatus, payload.event, {
          clearedSettlementId: clearedSettlementId ?? undefined,
        }).to;

        const updated = await tx
          .update(postDatedCheques)
          .set({ status: nextStatus, clearedSettlementId })
          .where(and(eq(postDatedCheques.id, pdc.id), eq(postDatedCheques.status, pdc.status)))
          .returning({ id: postDatedCheques.id });

        if (updated.length === 0) {
          throw new StateConflictError('Concurrent state update on post-dated cheque');
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: payload.event.toLowerCase(),
          entityType: 'post_dated_cheque',
          entityId: pdc.id,
          diffJson: { from: pdc.status, to: nextStatus, clearedSettlementId, settlementVoucherNo },
        });

        return { id: pdc.id, status: nextStatus, clearedSettlementId, settlementVoucherNo };
      },
    });

    return { pdc: result, replayed };
  });
}
