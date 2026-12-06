import { and, eq } from 'drizzle-orm';
import { assertEntryDateUnlocked } from '@tallymatic/accounting-core';
import { auditLogs, recurringTemplates, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { toMinor, type CreateRecurringTemplateInput, type UpdateRecurringStatusInput } from '@tallymatic/shared';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { resolveActorLockPolicyTx } from '../ledger/journal-writer.js';
import { assertRecurringAccountsValidTx, buildRecurringLines } from './recurring-draft.helper.js';

export async function createRecurringTemplate(
  db: TallymaticDb,
  input: CreateRecurringTemplateInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    if (input.endDate && input.endDate < input.nextRunDate) {
      throw new DomainError('Recurring endDate cannot precede nextRunDate', 400, 'INVALID_DATE_RANGE');
    }

    if (input.templateType === 'SI' && input.processAsDraft) {
      throw new DomainError('Draft sales invoices are not supported; set processAsDraft: false', 400, 'DRAFT_SI_UNSUPPORTED');
    }

    if (input.templateType === 'SI') {
      if (!input.payload.customerId || !input.payload.invoiceLines || input.payload.invoiceLines.length === 0) {
        throw new DomainError('Recurring SI requires customerId and invoiceLines', 400, 'INVALID_RECURRING_PAYLOAD');
      }
    } else if (input.templateType === 'JN') {
      if (!input.payload.journalLines || input.payload.journalLines.length < 2) {
        throw new DomainError('Recurring JN requires at least 2 journalLines', 400, 'INVALID_RECURRING_PAYLOAD');
      }
    } else if (!input.payload.amountMajor || toMinor(input.payload.amountMajor) <= 0n) {
      throw new DomainError(`Recurring ${input.templateType} requires positive amountMajor`, 400, 'INVALID_RECURRING_PAYLOAD');
    }

    if (input.templateType !== 'SI') {
      const lines = buildRecurringLines(input.templateType, input.payload, input.nextRunDate, input.name);

      await assertRecurringAccountsValidTx(tx, input.organizationId, input.templateType, input.payload, lines);
    }

    if (!input.processAsDraft) {
      const lockPolicy = await resolveActorLockPolicyTx(tx, input.organizationId, input.actorId);

      if (lockPolicy) {
        assertEntryDateUnlocked(input.nextRunDate, lockPolicy, todayIsoDate());
      }
    }

    const [created] = await tx
      .insert(recurringTemplates)
      .values({
        organizationId: input.organizationId,
        templateType: input.templateType,
        name: input.name,
        processAsDraft: input.processAsDraft,
        pattern: input.pattern,
        intervalCount: input.intervalCount,
        leadDays: input.leadDays,
        nextRunDate: input.nextRunDate,
        endDate: input.endDate ?? null,
        ordinalWeek: input.ordinalWeek ?? null,
        ordinalWeekday: input.ordinalWeekday ?? null,
        remainingOccurrences: input.remainingOccurrences ?? null,
        payloadJson: input.payload,
        status: 'active',
        createdBy: input.actorId,
      })
      .returning();

    if (!created) {
      throw new DomainError('Failed to create recurring template', 500, 'RECURRING_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'recurring_template',
      entityId: created.id,
      diffJson: { name: created.name, templateType: created.templateType, pattern: created.pattern },
    });

    return {
      template: {
        id: created.id,
        name: created.name,
        templateType: created.templateType,
        nextRunDate: created.nextRunDate,
        status: created.status,
      },
    };
  });
}

export async function updateRecurringTemplateStatus(
  db: TallymaticDb,
  input: UpdateRecurringStatusInput & { organizationId: string; templateId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(recurringTemplates)
      .where(and(eq(recurringTemplates.id, input.templateId), eq(recurringTemplates.organizationId, input.organizationId)))
      .for('update');

    if (!existing) {
      throw new NotFoundError('Recurring template not found');
    }

    if (existing.status === 'completed' || existing.status === 'cancelled') {
      throw new StateConflictError(`Terminal recurring template (${existing.status}) cannot change status`, 'TERMINAL_TEMPLATE');
    }

    const [updated] = await tx
      .update(recurringTemplates)
      .set({ status: input.status })
      .where(eq(recurringTemplates.id, existing.id))
      .returning();

    return { template: { id: updated?.id ?? existing.id, status: updated?.status ?? input.status } };
  });
}
