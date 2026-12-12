import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { writeResults } from './measure-results.mjs';
import { dropShops, openShop, seed, snapshot } from './measure-shop.mjs';

const work = resolve(process.env.D ?? tmpdir(), 'green');
const baseline = '28cbd19';
const warmups = 2;
const samples = 20;
const rows = [];
const checkout = '/api/pos/checkout';
const round = ms => Number(ms.toFixed(2));

async function measureRegister(shop, q) {
  const parameters = { limit: 50, slim: true, q };
  const start = performance.now();
  const direct = await shop.query(parameters);
  const queried = performance.now();
  const response = await fetch(shop.origin + '/api/sales/invoices?' + new URLSearchParams(parameters));
  const data = await response.text();
  const finished = performance.now();

  assert.equal(response.status, 200);
  const result = JSON.parse(data);
  const ids = result.invoices.map(row => row.id);

  assert.equal(result.totalInvoices, q ? 2000 : 20002);
  assert.equal(direct.totalInvoices, result.totalInvoices);
  assert.equal(new Set(ids).size, 50);
  assert.deepEqual(direct.invoices.map(row => row.id), ids);

  return {
    ids, matched: result.totalInvoices, bytes: Buffer.byteLength(data),
    queryMs: round(queried - start), responseMs: round(finished - queried),
  };
}

async function counter(browser, shop, touch) {
  const page = await browser.newPage({
    hasTouch: touch, viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  });
  const errors = [];
  let posts = 0;

  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
    }
  });
  page.on('response', response => {
    if (response.status() >= 400) {
      errors.push(response.status() + ' ' + new URL(response.url()).pathname);
    }

    if (response.url() === shop.origin + checkout) {
      posts += 1;
    }
  });

  if (touch) {
    await page.route('**' + checkout, async route => {
      await wait(150);
      await route.continue();
    });
  }

  await page.goto(shop.origin + '/pos');
  const search = page.locator('[data-pos-search]');
  const next = page.locator('[data-pos-new-sale]');
  const pay = page.locator('[data-pos-checkout-btn]');

  await search.waitFor();

  if (!touch) {
    await page.locator('[data-pos-product-id]').first().waitFor();
  }

  await page.evaluate(() => {
    document.addEventListener('keydown', () => window.effort.keys++, true);
    document.addEventListener('pointerdown', () => window.effort.pointers++, true);
  });

  return async () => {
    await page.evaluate(() => { window.effort = { keys: 0, pointers: 0 }; });
    const previous = posts;
    const start = performance.now();

    if (touch) {
      await search.tap();
    } else {
      assert.ok(await search.evaluate(el => el === document.activeElement));
    }

    await page.keyboard.type('acc-pd-35w');

    if (touch) {
      await page.locator('[data-pos-handheld-item]').filter({ hasText: '35W GaN' }).first().tap();
    } else {
      await page.keyboard.press('Enter');
    }

    await page.waitForFunction(() => document.querySelector('[data-pos-checkout-btn]')?.matches(':enabled'));
    const response = page.waitForResponse(shop.origin + checkout);
    const submit = performance.now();

    await (touch ? pay.tap() : page.keyboard.press('Shift+Enter'));

    const result = await response;

    assert.equal(result.status(), 201);
    await page.waitForFunction(() => document.querySelector('[data-pos-new-sale]')?.getClientRects().length);
    const receiptAt = performance.now();
    const { receipt, replayed } = await result.json();

    assert.equal(replayed, false);
    assert.equal(receipt.totalMinor, '200000');
    assert.equal(receipt.paidMinor, receipt.totalMinor);
    assert.equal(receipt.balanceDueMinor, '0');
    assert.ok(receipt.receiptVoucherNo);

    if (touch) {
      await next.tap();
    } else {
      await page.keyboard.press('Enter');
    }

    await page.waitForFunction(phone => document.querySelector('[data-pos-empty-cart]') &&
      !document.querySelector('[data-pos-receipt-dialog]') &&
      (phone || document.activeElement === document.querySelector('[data-pos-search]')), touch);
    const finished = performance.now();
    const effort = await page.evaluate(() => window.effort);

    assert.deepEqual(effort, touch ? { keys: 10, pointers: 4 } : { keys: 14, pointers: 0 });
    assert.equal(posts - previous, 1);
    assert.deepEqual(errors, []);

    return { taskMs: round(finished - start), receiptMs: round(receiptAt - submit), ...effort, errors: errors.length };
  };
}

async function paired(name, tasks) {
  process.stderr.write('Running ' + name + '\n');

  for (let i = -warmups; i < samples; i++) {
    const paired = {};

    for (const version of i % 2 ? ['after', 'before'] : ['before', 'after']) {
      paired[version] = await tasks[version]();
    }

    const { ids: left, ...before } = paired.before;
    const { ids: right, ...after } = paired.after;

    assert.deepEqual(left, right);

    if (i >= 0) {
      rows.push({ name, sample: i + 1, before, after });
    }
  }
}

mkdirSync(work, { recursive: true });
const dir = mkdtempSync(resolve(work, 'measure-'));
const browser = await chromium.launch();

try {
  const head = execFileSync('git', ['rev-parse', 'HEAD']).toString().trim();
  const before = snapshot(dir + '/before', baseline);
  const after = snapshot(dir + '/after');
  const fixture = await seed(after.path);

  for (const touch of [false, true]) {
    const a = await openShop(before, fixture);
    const b = await openShop(after, fixture);

    if (!touch) {
      for (const q of ['', 'Focus']) {
        await paired(q ? 'search' : 'date', {
          before: () => measureRegister(a, q),
          after: () => measureRegister(b, q),
        });
      }
    }

    await paired(touch ? 'touch' : 'keyboard', {
      before: await counter(browser, a, touch),
      after: await counter(browser, b, touch),
    });

    for (const shop of [a, b]) {
      await shop.verify(samples + warmups);
      await shop.close();
    }
  }

  writeResults({
    baseline, head, before: before.sha256, after: after.sha256,
    chromium: browser.version(), postgres: fixture.postgres, samples, warmups, rows,
  });
} catch (error) {
  process.stderr.write(error.stack + '\n');
  process.exitCode = 1;
} finally {
  await browser.close();
  dropShops();
  rmSync(dir, { recursive: true, force: true });
}

if (process.exitCode) {
  process.exit(process.exitCode);
}
