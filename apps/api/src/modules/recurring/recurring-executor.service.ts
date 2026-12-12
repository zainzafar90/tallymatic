import { and, eq } from 'drizzle-orm';
import {
  advanceRecurrenceDate,
  computeMissedScheduledDates,
  type RecurrencePattern,
} from '@tezaccount/accounting-core';
import { recurringExecutions, recurringTemplates, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { DomainError, NotFoundError, StateConflictError } from '../../infra/errors.js';
import { resolveTenantDefaultsTx, todayIsoDate } from '../../infra/tenant-context.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { createCombinedInvoiceInTx } from '../sales/combined-invoice.service.js';
import {
  assertRecurringAccountsValidTx,
  buildRecurringLines,
  createDraftJournalTx,
  type TemplatePayload,
} from './recurring-draft.helper.js';

export async function executeRecurringTemplate(
  db: TezAccountDb,
  input: { organizationId: string; templateId: string; scheduledDate?: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [tpl] = await tx
      .select()
      .from(recurringTemplates)
      .where(and(eq(recurringTemplates.id, input.templateId), eq(recurringTemplates.organizationId, input.organizationId)))
      .for('update');

    if (!tpl) {
      throw new NotFoundError('Recurring template not found');
    }

    const today = todayIsoDate();
    const scheduledDate = input.scheduledDate ?? tpl.nextRunDate ?? tpl.lastRunDate ?? today;
    const [already] = await tx
      .select()
      .from(recurringExecutions)
      .where(
        and(
          eq(recurringExecutions.organizationId, input.organizationId),
          eq(recurringExecutions.templateId, tpl.id),
          eq(recurringExecutions.scheduledDate, scheduledDate)
        )
      )
      .limit(1);

    if (already) {
      return {
        replayed: true,
        execution: {
          id: already.id, scheduledDate: already.scheduledDate, status: already.status, voucherNo: already.generatedVoucherNo,
          nextRunDate: tpl.nextRunDate,
        },
      };
    }

    if (tpl.status !== 'active') {
      throw new StateConflictError(`Recurring template is ${tpl.status}`, 'TEMPLATE_INACTIVE');
    }

    if (tpl.remainingOccurrences !== null && tpl.remainingOccurrences <= 0) {
      throw new StateConflictError('Recurring template has no remaining occurrences', 'TEMPLATE_EXHAUSTED');
    }

    if (tpl.endDate && scheduledDate > tpl.endDate) {
      throw new StateConflictError(`Scheduled date ${scheduledDate} exceeds endDate ${tpl.endDate}`, 'TEMPLATE_EXHAUSTED');
    }

    if (scheduledDate !== tpl.nextRunDate || scheduledDate > today) {
      throw new StateConflictError('Only the next due date can be processed', 'TEMPLATE_NOT_DUE');
    }

    const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
    const payload = tpl.payloadJson as TemplatePayload;
    const effectiveActorId = input.actorId ?? tpl.createdBy ?? undefined;
    let entityType = 'journal_entry';
    let entityId: string;
    let voucherNo: string;
    let execStatus: 'posted' | 'draft_created' = tpl.processAsDraft ? 'draft_created' : 'posted';

    if (tpl.templateType === 'SI') {
      if (tpl.processAsDraft) {
        throw new DomainError('Draft sales invoices are not supported', 400, 'DRAFT_SI_UNSUPPORTED');
      }

      if (!payload.customerId || !payload.invoiceLines || payload.invoiceLines.length === 0) {
        throw new DomainError('Recurring SI requires customerId and invoiceLines', 400, 'INVALID_RECURRING_PAYLOAD');
      }

      const { invoice } = await createCombinedInvoiceInTx(tx, {
        organizationId: input.organizationId,
        actorId: effectiveActorId,
        customerId: payload.customerId,
        invoiceDate: scheduledDate,
        reference: `REC:${tpl.name}`,
        notes: payload.memo,
        lines: payload.invoiceLines,
      });

      entityType = 'sales_invoice';
      entityId = invoice.id;
      voucherNo = invoice.invoiceNumber;
      execStatus = 'posted';
    } else {
      const vType = tpl.templateType as 'JN' | 'EP' | 'ER';
      const lines = buildRecurringLines(vType, payload, scheduledDate, tpl.name);

      await assertRecurringAccountsValidTx(tx, input.organizationId, vType, payload, lines);
      const res = tpl.processAsDraft
        ? await createDraftJournalTx(tx, { organizationId: input.organizationId, branchId: defaults.branchId, voucherType: vType, entryDate: scheduledDate, memo: payload.memo ?? tpl.name, lines })
        : await postJournalInTx(tx, { organizationId: input.organizationId, branchId: defaults.branchId, actorId: effectiveActorId, voucherType: vType, entryDate: scheduledDate, reference: `REC:${tpl.name}`, memo: payload.memo ?? tpl.name, lines });

      entityId = res.id;
      voucherNo = res.voucherNo;
    }

    const [exec] = await tx
      .insert(recurringExecutions)
      .values({
        organizationId: input.organizationId,
        templateId: tpl.id,
        scheduledDate,
        executedAt: new Date(),
        status: execStatus,
        generatedEntityType: entityType,
        generatedEntityId: entityId,
        generatedVoucherNo: voucherNo,
      })
      .returning();

    const nextDate = advanceRecurrenceDate(scheduledDate, {
      pattern: tpl.pattern as RecurrencePattern,
      intervalCount: tpl.intervalCount,
      ordinalWeek: tpl.ordinalWeek,
      ordinalWeekday: tpl.ordinalWeekday,
    });
    const nextRem = tpl.remainingOccurrences !== null ? Math.max(0, tpl.remainingOccurrences - 1) : null;
    const isCompleted = (nextRem !== null && nextRem === 0) || (tpl.endDate !== null && nextDate > tpl.endDate);

    await tx
      .update(recurringTemplates)
      .set({
        lastRunDate: scheduledDate,
        nextRunDate: isCompleted ? null : nextDate,
        remainingOccurrences: nextRem,
        status: isCompleted ? 'completed' : 'active',
      })
      .where(eq(recurringTemplates.id, tpl.id));

    return {
      replayed: false,
      execution: { id: exec?.id ?? '', scheduledDate, status: execStatus, voucherNo, nextRunDate: isCompleted ? null : nextDate },
    };
  });
}

export async function runDueRecurringForOrg(db: TezAccountDb, organizationId: string, asOfDate = todayIsoDate(), actorId?: string) {
  const today = todayIsoDate();
  const cutoff = asOfDate > today ? today : asOfDate;
  const templates = await withTenantTx(db, organizationId, async (tx) =>
    tx.select().from(recurringTemplates).where(and(eq(recurringTemplates.organizationId, organizationId), eq(recurringTemplates.status, 'active')))
  );
  const results = [];
  const errors: Array<{ templateId: string; scheduledDate: string; error: string }> = [];

  for (const tpl of templates) {
    const dueDates = computeMissedScheduledDates({
      nextRunDate: tpl.nextRunDate,
      asOfDate: cutoff,
      rule: {
        pattern: tpl.pattern as RecurrencePattern,
        intervalCount: tpl.intervalCount,
        ordinalWeek: tpl.ordinalWeek,
        ordinalWeekday: tpl.ordinalWeekday,
        endDate: tpl.endDate,
        remainingOccurrences: tpl.remainingOccurrences,
      },
      maxCount: 12,
    });

    for (const scheduledDate of dueDates) {
      try {
        results.push(await executeRecurringTemplate(db, { organizationId, templateId: tpl.id, scheduledDate, actorId }));
      } catch (err) {
        errors.push({ templateId: tpl.id, scheduledDate, error: (err as Error).message });
        break;
      }
    }
  }

  return { executedCount: results.filter((r) => !r.replayed).length, failedCount: errors.length, results, errors };
}
