import { sql } from 'drizzle-orm';
import { products, salesInvoiceLines } from '@tezaccount/db';

export const soldProductFields = {
  productCode: sql<string>`COALESCE(${salesInvoiceLines.soldProductCode}, ${products.code})`,
  productName: sql<string>`COALESCE(${salesInvoiceLines.soldProductName}, ${products.name})`,
};
