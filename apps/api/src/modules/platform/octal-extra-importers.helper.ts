import { eq } from 'drizzle-orm';
import {
  accountSections,
  accounts,
  customers,
  priceListCustomers,
  priceListItems,
  priceLists,
  products,
  type TallymaticTx,
} from '@tallymatic/db';
import { sanitizeMoneyCsv } from './csv-parser.helper.js';
import type { ImportRowError } from './octal-opening-importer.helper.js';

export { importPartyOpeningBalancesTx } from './octal-party-opening.helper.js';

const VALID_CATEGORIES = new Set(['asset', 'liability', 'equity', 'income', 'expense']);

export async function importCoaAccountsTx(
  tx: TallymaticTx,
  params: { organizationId: string; dryRun: boolean; parsed: Array<Record<string, string>> }
): Promise<{ importedRows: number; skippedRows: number; errors: ImportRowError[] }> {
  const existingSections = await tx.select().from(accountSections).where(eq(accountSections.organizationId, params.organizationId));
  const sectionByCode = new Map(existingSections.map((s) => [s.code, s.id]));
  const errors: ImportRowError[] = [];
  let importedRows = 0;
  let skippedRows = 0;

  for (let i = 0; i < params.parsed.length; i++) {
    const r = params.parsed[i] ?? {};
    const code = (r.code || r.accountcode || r.nominalcode || '').trim();
    const name = (r.name || r.accountname || '').trim();
    const category = (r.category || r.type || '').trim().toLowerCase();

    if (!code || !name || !VALID_CATEGORIES.has(category)) {
      errors.push({ row: i + 2, reason: 'Requires code, name, and valid category (asset/liability/equity/income/expense)' });
      skippedRows += 1;
      continue;
    }

    if (!params.dryRun) {
      const secCode = (r.sectioncode || code.slice(0, 4) || '9000').trim();
      let sectionId = sectionByCode.get(secCode);

      if (!sectionId) {
        const [sec] = await tx
          .insert(accountSections)
          .values({ organizationId: params.organizationId, code: secCode, name: r.sectionname || `${category.toUpperCase()} (${secCode})`, category })
          .onConflictDoNothing()
          .returning({ id: accountSections.id });

        sectionId = sec?.id ?? existingSections[0]?.id;

        if (sectionId) {
          sectionByCode.set(secCode, sectionId);
        }
      }

      if (!sectionId) {
        skippedRows += 1;
        continue;
      }

      const isBank = (r.isbankorcash || '').toLowerCase() === 'true' || (r.isbankorcash || '') === '1';
      const [inserted] = await tx
        .insert(accounts)
        .values({ organizationId: params.organizationId, sectionId, category, code, name, isBankOrCash: isBank, allowPaymentReceipt: isBank })
        .onConflictDoNothing()
        .returning({ id: accounts.id });

      if (!inserted) {
        skippedRows += 1;
        continue;
      }
    }

    importedRows += 1;
  }

  return { importedRows, skippedRows, errors };
}

export async function importPriceListsTx(
  tx: TallymaticTx,
  params: { organizationId: string; dryRun: boolean; parsed: Array<Record<string, string>> }
): Promise<{ importedRows: number; skippedRows: number; errors: ImportRowError[] }> {
  const [prodRows, custRows, existingLists] = await Promise.all([
    tx.select({ id: products.id, code: products.code }).from(products).where(eq(products.organizationId, params.organizationId)),
    tx.select({ id: customers.id, accountNumber: customers.accountNumber }).from(customers).where(eq(customers.organizationId, params.organizationId)),
    tx.select().from(priceLists).where(eq(priceLists.organizationId, params.organizationId)),
  ]);
  const prodByCode = new Map(prodRows.map((p) => [p.code.toUpperCase(), p.id]));
  const custByCode = new Map(custRows.map((c) => [c.accountNumber.toUpperCase(), c.id]));
  const listByName = new Map(existingLists.map((l) => [l.name.toLowerCase(), l.id]));
  const errors: ImportRowError[] = [];
  let importedRows = 0;
  let skippedRows = 0;

  for (let i = 0; i < params.parsed.length; i++) {
    const r = params.parsed[i] ?? {};
    const listName = (r.pricelistname || r.pricelist || r.tier || '').trim();
    const sku = (r.productcode || r.sku || r.code || '').toUpperCase().trim();
    const customPriceMinor = sanitizeMoneyCsv(r.customprice ?? r.saleprice ?? r.rate ?? r.price);
    const productId = prodByCode.get(sku);

    if (!listName || !productId || customPriceMinor === null || customPriceMinor <= 0n) {
      errors.push({ row: i + 2, reason: 'Requires priceListName, existing productCode/sku, and positive customPrice' });
      skippedRows += 1;
      continue;
    }

    if (!params.dryRun) {
      let listId = listByName.get(listName.toLowerCase());

      if (!listId) {
        const [created] = await tx
          .insert(priceLists)
          .values({ organizationId: params.organizationId, name: listName, status: 'active' })
          .returning({ id: priceLists.id });

        listId = created?.id;

        if (listId) {
          listByName.set(listName.toLowerCase(), listId);
        }
      }

      if (listId) {
        const overrideDiscounts = (r.overridediscounts || '').toLowerCase() === 'true';

        await tx
          .insert(priceListItems)
          .values({ organizationId: params.organizationId, priceListId: listId, productId, customPriceMinor, overrideDiscounts })
          .onConflictDoUpdate({
            target: [priceListItems.organizationId, priceListItems.priceListId, priceListItems.productId],
            set: { customPriceMinor, overrideDiscounts },
          });

        const custCode = (r.customercode || r.accountnumber || '').toUpperCase().trim();
        const customerId = custCode ? custByCode.get(custCode) : undefined;

        if (customerId) {
          await tx
            .insert(priceListCustomers)
            .values({ organizationId: params.organizationId, priceListId: listId, customerId })
            .onConflictDoNothing();
        }
      }
    }

    importedRows += 1;
  }

  return { importedRows, skippedRows, errors };
}
