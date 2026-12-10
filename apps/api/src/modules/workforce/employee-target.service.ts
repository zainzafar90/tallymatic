import { and, eq } from 'drizzle-orm';
import { auditLogs, employees, salesTargets, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import {
  minorToNumber,
  pctToBps,
  toMinor,
  type CreateEmployeeInput,
  type CreateSalesTargetInput,
} from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';

export async function createEmployee(
  db: TezAccountDb,
  input: CreateEmployeeInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const rateBps = pctToBps(input.commissionRatePct ?? 0);
    const [emp] = await tx
      .insert(employees)
      .values({
        organizationId: input.organizationId,
        code: input.code.toUpperCase(),
        name: input.name,
        email: input.email ?? null,
        phone: input.phone ?? null,
        commissionEligible: input.commissionEligible,
        commissionRateBps: rateBps,
        status: 'active',
      })
      .returning();

    if (!emp) {
      throw new DomainError('Failed to create employee', 500, 'EMPLOYEE_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'employee',
      entityId: emp.id,
      diffJson: { code: emp.code, name: emp.name, commissionRateBps: rateBps },
    });

    return {
      employee: {
        id: emp.id,
        code: emp.code,
        name: emp.name,
        commissionEligible: emp.commissionEligible,
        commissionRatePct: emp.commissionRateBps / 100,
      },
    };
  });
}

export async function createSalesTarget(
  db: TezAccountDb,
  input: CreateSalesTargetInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    if (input.endDate < input.startDate) {
      throw new DomainError('Target endDate cannot precede startDate', 400, 'INVALID_DATE_RANGE');
    }

    const [emp] = await tx
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.id, input.employeeId), eq(employees.organizationId, input.organizationId)))
      .limit(1);

    if (!emp) {
      throw new NotFoundError('Employee not found');
    }

    const revenueTargetMinor = toMinor(input.revenueTargetMajor);
    const [target] = await tx
      .insert(salesTargets)
      .values({
        organizationId: input.organizationId,
        employeeId: emp.id,
        periodType: input.periodType,
        startDate: input.startDate,
        endDate: input.endDate,
        revenueTargetMinor,
        countTarget: input.countTarget,
        notes: input.notes ?? null,
        status: 'active',
      })
      .returning();

    if (!target) {
      throw new DomainError('Failed to create sales target', 500, 'TARGET_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'sales_target',
      entityId: target.id,
      diffJson: { employeeId: emp.id, revenueTargetMinor: revenueTargetMinor.toString() },
    });

    return {
      target: {
        id: target.id,
        employeeId: target.employeeId,
        revenueTarget: minorToNumber(revenueTargetMinor),
        countTarget: target.countTarget,
      },
    };
  });
}
