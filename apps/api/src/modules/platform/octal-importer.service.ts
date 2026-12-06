import { randomBytes } from 'node:crypto';
import {
  auditLogs,
  customers,
  importBatches,
  suppliers,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { pctToBps, toMinor, type OctalImportInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx, todayIsoDate } from '../../infra/tenant-context.js';
import { parseCsvTable } from './csv-parser.helper.js';
import {
  importOpeningBalancesTx,
  importProductsOpeningStockTx,
  type ImportRowError,
} from './octal-opening-importer.helper.js';

function parseOptionalMinor(raw: string | undefined): bigint | null {
  if (!raw || raw.trim() === '') {
    return 0n;
  }

  try {
    const val = toMinor(raw);

    return val >= 0n ? val : null;
  } catch {
    return null;
  }
}

export async function runOctalDataImport(
  db: TallymaticDb,
  input: OctalImportInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  const parsed = parseCsvTable(input.csvText);

  if (parsed.length === 0) {
    throw new DomainError('CSV must include a header row and at least one data row', 400, 'EMPTY_IMPORT');
  }

  if (parsed.length > 1000) {
    throw new DomainError('Import batch exceeds 1000-row safety limit', 400, 'IMPORT_LIMIT_EXCEEDED');
  }

  return withTenantTx(db, input.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: input.organizationId,
      scope: `POST:/api/platform/import:${input.entityType}`,
      idempotencyKey: input.dryRun ? undefined : input.idempotencyKey,
      requestPayload: {
        entityType: input.entityType,
        sourceFormat: input.sourceFormat,
        entryDate: input.entryDate ?? null,
        csvText: input.csvText,
      },
      statusCode: 201,
      execute: async () => {
        const entryDate = input.entryDate ?? todayIsoDate();
        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
        let errors: ImportRowError[] = [];
        let importedRows = 0;
        let skippedRows = 0;

        if (input.entityType === 'customers') {
          for (let i = 0; i < parsed.length; i++) {
            const r = parsed[i] ?? {};
            const acc = r.accountnumber || r.code || `CUS-IMP-${i + 1}`;
            const name = r.businessname || r.name;

            if (!name) {
              errors.push({ row: i + 2, reason: 'Missing businessName/name' });
              skippedRows += 1;
              continue;
            }

            const discPct = Number(r.discountpct || 0);
            const creditLimitMinor = parseOptionalMinor(r.creditlimit);

            if (!Number.isFinite(discPct) || discPct < 0 || discPct > 100 || creditLimitMinor === null) {
              errors.push({ row: i + 2, reason: 'Invalid discountPct or negative/malformed creditLimit' });
              skippedRows += 1;
              continue;
            }

            if (!input.dryRun) {
              const [inserted] = await tx
                .insert(customers)
                .values({
                  organizationId: input.organizationId,
                  accountNumber: acc.toUpperCase(),
                  businessName: name,
                  phone: r.phone || null,
                  defaultDiscountBps: pctToBps(discPct),
                  creditLimitMinor,
                  liveKhataToken: randomBytes(16).toString('hex'),
                })
                .onConflictDoNothing()
                .returning({ id: customers.id });

              if (!inserted) {
                skippedRows += 1;
                continue;
              }
            }

            importedRows += 1;
          }
        } else if (input.entityType === 'suppliers') {
          for (let i = 0; i < parsed.length; i++) {
            const r = parsed[i] ?? {};
            const acc = r.accountnumber || r.code || `SUP-IMP-${i + 1}`;
            const name = r.businessname || r.name;

            if (!name) {
              errors.push({ row: i + 2, reason: 'Missing businessName/name' });
              skippedRows += 1;
              continue;
            }

            if (!input.dryRun) {
              const [inserted] = await tx
                .insert(suppliers)
                .values({
                  organizationId: input.organizationId,
                  accountNumber: acc.toUpperCase(),
                  businessName: name,
                  phone: r.phone || null,
                })
                .onConflictDoNothing()
                .returning({ id: suppliers.id });

              if (!inserted) {
                skippedRows += 1;
                continue;
              }
            }

            importedRows += 1;
          }
        } else if (input.entityType === 'products_opening_stock') {
          const res = await importProductsOpeningStockTx(tx, {
            organizationId: input.organizationId,
            branchId: defaults.branchId,
            warehouseId: defaults.mainWarehouseId,
            actorId: input.actorId,
            entryDate,
            dryRun: input.dryRun,
            parsed,
          });

          importedRows = res.importedRows;
          skippedRows = res.skippedRows;
          errors = res.errors;
        } else {
          const res = await importOpeningBalancesTx(tx, {
            organizationId: input.organizationId,
            branchId: defaults.branchId,
            actorId: input.actorId,
            entryDate,
            dryRun: input.dryRun,
            parsed,
          });

          importedRows = res.importedRows;
          skippedRows = res.skippedRows;
          errors = res.errors;
        }

        const [batch] = await tx
          .insert(importBatches)
          .values({
            organizationId: input.organizationId,
            sourceFormat: input.sourceFormat,
            entityType: input.entityType,
            status: input.dryRun ? 'validated' : 'imported',
            totalRows: parsed.length,
            importedRows,
            skippedRows,
            errorsJson: errors,
            createdBy: input.actorId ?? null,
          })
          .returning();

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId,
          actorId: input.actorId,
          eventType: 'import',
          entityType: input.entityType,
          entityId: batch?.id,
          diffJson: { dryRun: input.dryRun, totalRows: parsed.length, importedRows, skippedRows },
        });

        return { batchId: batch?.id ?? '', dryRun: input.dryRun, totalRows: parsed.length, importedRows, skippedRows, errors };
      },
    });

    return { ...result, replayed };
  });
}
