import { randomBytes } from 'node:crypto';
import {
  auditLogs,
  customers,
  importBatches,
  suppliers,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { pctToBps, type OctalImportInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx, todayIsoDate } from '../../infra/tenant-context.js';
import { assertDateNotLockedTx } from '../ledger/lock-date.helper.js';
import { normalizePkPhone, parseCsvTable, sanitizeMoneyCsv, sanitizePercentCsv } from './csv-parser.helper.js';
import { importCoaAccountsTx, importPartyOpeningBalancesTx, importPriceListsTx } from './octal-extra-importers.helper.js';
import {
  importOpeningBalancesTx,
  importProductsOpeningStockTx,
  type ImportRowError,
} from './octal-opening-importer.helper.js';

export async function runOctalDataImport(
  db: TallymaticDb,
  input: OctalImportInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  const parsed = parseCsvTable(input.csvText);

  if (parsed.length === 0) {
    throw new DomainError('CSV must include a header row and at least one data row', 400, 'EMPTY_IMPORT');
  }

  if (parsed.length > 10_000) {
    throw new DomainError('Import batch exceeds 10,000-row safety limit', 400, 'IMPORT_LIMIT_EXCEEDED');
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
        const isDatedImport =
          input.entityType === 'products_opening_stock' ||
          input.entityType === 'opening_balances' ||
          input.entityType === 'customer_opening_balances' ||
          input.entityType === 'supplier_opening_balances';

        if (isDatedImport) {
          await assertDateNotLockedTx(tx, input.organizationId, input.actorId, entryDate);
        }

        const defaults = await resolveTenantDefaultsTx(tx, input.organizationId);
        let errors: ImportRowError[] = [];
        let importedRows = 0;
        let skippedRows = 0;

        if (input.entityType === 'customers') {
          for (let i = 0; i < parsed.length; i++) {
            const r = parsed[i] ?? {};

            if (r.__overflowcols) {
              errors.push({ row: i + 2, reason: 'Row has extra unquoted comma columns; quote amounts containing commas' });
              skippedRows += 1;
              continue;
            }

            const acc = r.accountnumber || r.accountno || r.code || `CUS-${String(i + 1).padStart(4, '0')}`;
            const name = (r.businessname || r.customername || r.name || '').trim();

            if (!name) {
              errors.push({ row: i + 2, reason: 'Missing businessName/customerName/name' });
              skippedRows += 1;
              continue;
            }

            const discPct = sanitizePercentCsv(r.discountpct ?? r.discount);
            const creditLimitMinor = sanitizeMoneyCsv(r.creditlimit);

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
                  phone: normalizePkPhone(r.phone || r.mobile),
                  defaultDiscountBps: pctToBps(discPct),
                  creditLimitMinor,
                  portalEnabled: true,
                  liveKhataToken: randomBytes(16).toString('hex'),
                })
                .onConflictDoNothing()
                .returning({ id: customers.id });

              if (!inserted) {
                errors.push({ row: i + 2, reason: `Duplicate account code ${acc.toUpperCase()} already exists (skipped)` });
                skippedRows += 1;
                continue;
              }
            }

            importedRows += 1;
          }
        } else if (input.entityType === 'suppliers') {
          for (let i = 0; i < parsed.length; i++) {
            const r = parsed[i] ?? {};
            const acc = r.accountnumber || r.accountno || r.code || `SUP-${String(i + 1).padStart(4, '0')}`;
            const name = (r.businessname || r.suppliername || r.name || '').trim();

            if (!name) {
              errors.push({ row: i + 2, reason: 'Missing businessName/supplierName/name' });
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
                  phone: normalizePkPhone(r.phone || r.mobile),
                  defaultWhtRateCode: r.whtratecode || r.whtratepct || null,
                })
                .onConflictDoNothing()
                .returning({ id: suppliers.id });

              if (!inserted) {
                errors.push({ row: i + 2, reason: `Duplicate account code ${acc.toUpperCase()} already exists (skipped)` });
                skippedRows += 1;
                continue;
              }
            }

            importedRows += 1;
          }
        } else if (input.entityType === 'products_opening_stock') {
          const res = await importProductsOpeningStockTx(tx, {
            organizationId: input.organizationId, branchId: defaults.branchId, warehouseId: defaults.mainWarehouseId,
            actorId: input.actorId, entryDate, dryRun: input.dryRun, parsed,
          });

          ({ importedRows, skippedRows, errors } = res);
        } else if (input.entityType === 'coa') {
          ({ importedRows, skippedRows, errors } = await importCoaAccountsTx(tx, { organizationId: input.organizationId, dryRun: input.dryRun, parsed }));
        } else if (input.entityType === 'price_lists') {
          ({ importedRows, skippedRows, errors } = await importPriceListsTx(tx, { organizationId: input.organizationId, dryRun: input.dryRun, parsed }));
        } else if (input.entityType === 'customer_opening_balances' || input.entityType === 'supplier_opening_balances') {
          const res = await importPartyOpeningBalancesTx(tx, {
            organizationId: input.organizationId, branchId: defaults.branchId, actorId: input.actorId, entryDate,
            dryRun: input.dryRun, side: input.entityType === 'customer_opening_balances' ? 'customer' : 'supplier', parsed,
          });

          ({ importedRows, skippedRows, errors } = res);
        } else {
          const res = await importOpeningBalancesTx(tx, {
            organizationId: input.organizationId, branchId: defaults.branchId, actorId: input.actorId, entryDate, dryRun: input.dryRun, parsed,
          });

          ({ importedRows, skippedRows, errors } = res);
        }

        const [batch] = await tx
          .insert(importBatches)
          .values({
            organizationId: input.organizationId, sourceFormat: input.sourceFormat, entityType: input.entityType,
            status: input.dryRun ? 'validated' : 'imported', totalRows: parsed.length, importedRows, skippedRows,
            errorsJson: errors, createdBy: input.actorId ?? null,
          })
          .returning();

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId, actorId: input.actorId, eventType: 'import',
          entityType: input.entityType, entityId: batch?.id,
          diffJson: { dryRun: input.dryRun, totalRows: parsed.length, importedRows, skippedRows },
        });

        return { batchId: batch?.id ?? '', dryRun: input.dryRun, totalRows: parsed.length, importedRows, skippedRows, errors };
      },
    });

    return { ...result, replayed };
  });
}
