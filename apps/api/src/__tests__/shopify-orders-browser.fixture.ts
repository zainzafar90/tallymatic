import { eq, inArray } from 'drizzle-orm';
import { branches, customers, idempotencyKeys, salesOrders, withTenantTx, type TezAccountDb } from '@tezaccount/db';

export async function seedWebsiteOrders(db: TezAccountDb, organizationId: string, today: string) {
  const imported = new Date(today + 'T09:44:00+05:00');
  const previous = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
  const alternate = crypto.randomUUID();
  const { eventIds, orderIds } = await withTenantTx(db, organizationId, async tx => {
    const [customer] = await tx.select({ id: customers.id }).from(customers).limit(1);
    const allBranches = await tx.select({ id: branches.id, isDefault: branches.isDefault }).from(branches);
    const branch = allBranches.find(row => row.isDefault) ?? allBranches[0];

    if (!customer || !branch) {
      throw new Error('Website Orders fixture requires a customer and branch');
    }

    await tx.insert(branches).values({ organizationId, id: alternate, code: 'WEB-ALT', name: 'Alternate counter' });

    const orders = await tx.insert(salesOrders).values(Array.from({ length: 27 }, (_, i) => ({
      organizationId, branchId: branch.id, customerId: customer.id, docNumber: 'SO-WEB-' + (1840 - i),
      docDate: i < 3 || i === 26 ? today : previous,
      totalMinor: [1250025n, 275050n, 450050n][i] ?? 20000n,
      status: i === 1 ? 'dispatched' : 'approved', notes: 'Shopify Order #unverified',
    }))).returning({ id: salesOrders.id, docNumber: salesOrders.docNumber });
    const events = await tx.insert(idempotencyKeys).values(orders.slice(0, 26).map((order, i) => ({
      organizationId, scope: 'POST:/api/public/webhooks/shopify', statusCode: 201,
      idempotencyKey: 'shopify:#' + (8210 - i), createdAt: new Date(imported.getTime() - i * 3600000),
      responseJson: { id: order.id, docNumber: order.docNumber, docType: 'SO', status: 'approved' },
    }))).returning({ id: idempotencyKeys.id });

    return { eventIds: events.map(row => row.id), orderIds: orders.map(row => row.id) };
  });

  const cleanup = () => withTenantTx(db, organizationId, async tx => {
    await tx.delete(idempotencyKeys).where(inArray(idempotencyKeys.id, eventIds));
    await tx.delete(salesOrders).where(inArray(salesOrders.id, orderIds));
    await tx.delete(branches).where(eq(branches.id, alternate));
  });

  return { alternate, organizationId, cleanup };
}
