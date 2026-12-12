import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { and, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  auditLogs,
  budgets,
  customers,
  projects,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import {
  minorToNumber,
  toMinor,
  type CreateBudgetInput,
  type CreateProjectInput,
  type UpdateProjectStatusInput,
} from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';

export async function createProject(
  db: TezAccountDb,
  input: CreateProjectInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    if (input.startDate && input.endDate && input.endDate < input.startDate) {
      throw new DomainError('Project endDate cannot precede startDate', 400, 'INVALID_DATE_RANGE');
    }

    if (input.customerId) {
      const [cust] = await tx
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.id, input.customerId), eq(customers.organizationId, input.organizationId)))
        .limit(1);

      if (!cust) {
        throw new NotFoundError('Customer not found in organization');
      }
    }

    const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, input.organizationId);
    const budgetMinor = toMinor(input.budgetMajor, baseDigits);
    const [project] = await tx
      .insert(projects)
      .values({
        organizationId: input.organizationId,
        code: input.code.toUpperCase(),
        name: input.name,
        budgetMinor,
        startDate: input.startDate ?? null,
        endDate: input.endDate ?? null,
        customerId: input.customerId ?? null,
        notes: input.notes ?? null,
        status: 'active',
      })
      .returning();

    if (!project) {
      throw new DomainError('Failed to create project', 500, 'PROJECT_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'project',
      entityId: project.id,
      diffJson: { code: project.code, budgetMinor: budgetMinor.toString() },
    });

    return {
      project: { id: project.id, code: project.code, name: project.name, budget: minorToNumber(budgetMinor, baseDigits), status: project.status },
    };
  });
}

export async function updateProjectStatus(
  db: TezAccountDb,
  input: UpdateProjectStatusInput & { organizationId: string; projectId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [updated] = await tx
      .update(projects)
      .set({ status: input.status })
      .where(and(eq(projects.id, input.projectId), eq(projects.organizationId, input.organizationId)))
      .returning();

    if (!updated) {
      throw new NotFoundError('Project not found');
    }

    return { project: { id: updated.id, code: updated.code, status: updated.status } };
  });
}

export async function createBudget(
  db: TezAccountDb,
  input: CreateBudgetInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    if (input.endDate < input.startDate) {
      throw new DomainError('Budget endDate cannot precede startDate', 400, 'INVALID_DATE_RANGE');
    }

    const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, input.organizationId);
    const codes = [...new Set(input.lines.map((l) => l.accountCode))];

    if (codes.length !== input.lines.length) {
      throw new DomainError('Duplicate account codes are not allowed in a budget', 400, 'DUPLICATE_BUDGET_ACCOUNT');
    }

    const acctRows = await tx
      .select({ code: accounts.code, category: accounts.category, status: accounts.status })
      .from(accounts)
      .where(and(eq(accounts.organizationId, input.organizationId), inArray(accounts.code, codes)));

    if (
      acctRows.length !== codes.length ||
      acctRows.some((a) => a.status !== 'active' || (a.category !== 'income' && a.category !== 'expense'))
    ) {
      throw new DomainError(
        'Budget lines must reference active income or expense COA accounts',
        400,
        'INVALID_BUDGET_ACCOUNT'
      );
    }

    const linesJson = input.lines.map((l) => ({
      accountCode: l.accountCode,
      annualBudgetMinor: toMinor(l.annualBudgetMajor, baseDigits).toString(),
    }));
    const [budget] = await tx
      .insert(budgets)
      .values({
        organizationId: input.organizationId,
        name: input.name,
        fiscalYear: input.fiscalYear,
        startDate: input.startDate,
        endDate: input.endDate,
        projectId: input.projectId ?? null,
        businessUnitId: input.businessUnitId ?? null,
        linesJson,
        status: 'active',
      })
      .returning();

    if (!budget) {
      throw new DomainError('Failed to create budget', 500, 'BUDGET_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'budget',
      entityId: budget.id,
      diffJson: { name: budget.name, fiscalYear: budget.fiscalYear, lineCount: linesJson.length },
    });

    return { budget: { id: budget.id, name: budget.name, fiscalYear: budget.fiscalYear } };
  });
}
