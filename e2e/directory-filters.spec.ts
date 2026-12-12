import { expect, test } from '@playwright/test';
import { attachBrowserErrorGuards, enableModulesForE2e } from './e2e-helpers.js';

test('Customer and Supplier directories retain contact, status, balance and sort on reload', async ({ request, page }) => {
  const guard = attachBrowserErrorGuards(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const paths: string[] = [];

  page.on('request', req => paths.push(new URL(req.url()).pathname));

  for (const [entity, path, key] of [['customers', '/sales/customers', 'customer'], ['suppliers', '/purchases/suppliers', 'supplier']] as const) {
    const name = 'Directory ' + key + ' ' + suffix;
    const email = key + '-' + suffix + '@example.test';
    const created = await request.post('/api/masters/' + entity, {
      data: { businessName: name, email, contactName: 'Directory Agent', mobile: '03001112345' },
    });

    expect(created.status(), await created.text()).toBe(201);

    const id = (await created.json())[key].id;
    const archived = await request.patch('/api/masters/' + entity + '/' + id, { data: { status: 'inactive' } });

    expect(archived.status(), await archived.text()).toBe(200);

    await page.goto(path);

    const input = page.getByPlaceholder(new RegExp('Search ' + key + ' name'));
    const row = page.getByRole('row').filter({ hasText: name });
    const status = page.getByRole('group', { name: 'Filter by record status' });
    const table = page.getByRole('table');
    const sort = table.getByRole('button', { name: 'Phone' });

    let release: () => void = () => {};
    const holdResponse = new Promise<void>(resolve => {
      release = resolve;
    });
    const lookup = page.waitForRequest(req => new URL(req.url()).searchParams.get('q') === email);

    await page.route('**/api/**', async route => {
      if (new URL(route.request().url()).searchParams.get('q') === email) {
        await holdResponse;
      }

      await route.continue();
    });

    await input.fill(email);
    await lookup;
    await expect(table.getByRole('rowgroup').last()).toHaveAttribute('aria-busy', 'true');
    await expect(table.getByRole('button', { name: /^(Edit|Statement|Pay)$/ })).toHaveCount(0);
    release();
    await expect(row).toBeVisible();
    await page.unroute('**/api/**');
    await status.getByRole('button', { name: 'Archived' }).click();
    await expect(row).toContainText('03001112345');
    await page.getByRole('button', { name: /Amount filters/ }).click();
    await page.getByLabel('Minimum balance').fill('0');
    await page.getByLabel('Maximum balance').fill('0');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await sort.click();
    await sort.click();
    await expect(page).toHaveURL(/sortDir=desc/);
    await page.reload();
    await expect(input).toHaveValue(email);
    await expect(row).toContainText('Directory Agent');
    await expect(status.getByRole('button', { name: 'Archived' })).toHaveAttribute('aria-pressed', 'true');
    await expect(table.getByRole('columnheader', { name: 'Phone' })).toHaveAttribute('aria-sort', 'descending');
    await expect(page).toHaveURL(/maxBalance=0/);
    await status.getByRole('button', { name: 'Active' }).click();
    await expect(row).toHaveCount(0);
  }

  expect(paths).not.toContain('/api/purchases/overview');
  guard.assertClean();
});

test('Products combine Business Unit, category subtree, stock and price with a shareable URL', async ({ request, page }) => {
  const guard = attachBrowserErrorGuards(page);
  const code = 'DIR' + crypto.randomUUID().slice(0, 6).toUpperCase();

  await enableModulesForE2e(request);

  const unit = await request.post('/api/masters/business-units', { data: { name: 'Division ' + code, code } });
  const root = await request.post('/api/masters/categories', { data: { name: 'Root ' + code } });

  expect(unit.status(), await unit.text()).toBe(201);
  expect(root.status(), await root.text()).toBe(201);

  const businessUnitId = (await unit.json()).businessUnit.id;
  const categoryId = (await root.json()).category.id;
  const leaf = await request.post('/api/masters/categories', { data: { name: 'Child ' + code, parentId: categoryId } });

  expect(leaf.status(), await leaf.text()).toBe(201);

  const item = await request.post('/api/masters/products', {
    data: {
      name: 'Panel ' + code, code, salePriceMajor: '998.75', purchaseCostMajor: '390',
      defaultBusinessUnitId: businessUnitId, categoryId: (await leaf.json()).category.id,
    },
  });

  expect(item.status(), await item.text()).toBe(201);

  await page.goto('/inventory/products');
  await page.getByPlaceholder(/Filter by name or code/).fill(code);
  await page.getByLabel('Filter by business unit').fill(code);
  await page.getByRole('option', { name: new RegExp('Division ' + code) }).click();
  await page.getByLabel('Filter by product category').fill(code);
  await page.getByRole('option', { name: 'Root ' + code, exact: true }).click();
  await page.getByRole('button', { name: 'Out of Stock', exact: true }).click();
  await page.getByRole('button', { name: /Amount filters/ }).click();
  await page.getByLabel('Minimum amount').fill('998.75');
  await page.getByLabel('Maximum amount').fill('998.75');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.getByRole('table').getByRole('button', { name: 'Qty on Hand' }).click();
  await page.reload();

  const params = new URL(page.url()).searchParams;
  const row = page.getByRole('row').filter({ hasText: 'Panel ' + code });

  expect(params.get('businessUnitId')).toBe(businessUnitId);
  expect(params.get('categoryId')).toBe(categoryId);
  expect(params.get('sortBy')).toBe('stockOnHand');
  expect(params.get('stockFilter')).toBe('out_of_stock');
  expect(params.get('minAmount')).toBe('998.75');
  await expect(row).toContainText('Child ' + code);
  await page.getByRole('button', { name: 'Low Stock', exact: true }).click();
  await expect(row).toHaveCount(0);
  guard.assertClean();
});
