import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const api = createRequire(resolve('apps/api/package.json'));
const { getRequestListener } = api('@hono/node-server');
const { sql } = api('drizzle-orm');
const { PGHOST, PGPORT, PGUSER } = process.env;
const databases = [];
const prefix = 'tezaccount_e2e_measure_' + randomUUID().replaceAll('-', '').slice(0, 10);

assert.equal(PGHOST, '127.0.0.1');
assert.match(PGPORT, /^\d+$/);
assert.match(PGUSER, /^\w+$/);
api('tsx/esm/api').register();

export function snapshot(path, revision) {
  const sources = ['apps', 'packages', 'package.json', 'pnpm-lock.yaml', 'tsconfig.base.json'];
  const git = (...args) => execFileSync('git', args, { maxBuffer: 64 * 1024 * 1024 });

  mkdirSync(path);

  if (revision) {
    const archive = git('archive', revision, ...sources);

    execFileSync('tar', ['-x', '-C', path], { input: archive });
  } else {
    const names = git('ls-files', '-coz', '--exclude-standard', '--', ...sources);

    execFileSync('rsync', ['-a', '--from0', '--files-from=-', './', path], { input: names });
  }

  const hash = createHash('sha256');
  const paths = execFileSync('find', ['.', '-type', 'f'], { cwd: path }).toString().trim().split('\n').sort();

  for (const file of paths) {
    hash.update(file).update('\0').update(readFileSync(resolve(path, file))).update('\0');
  }

  assert.deepEqual(readFileSync(resolve(path, 'pnpm-lock.yaml')), readFileSync('pnpm-lock.yaml'));
  symlinkSync(resolve('node_modules'), resolve(path, 'node_modules'));
  const modules = ['apps/api', 'apps/web', 'packages/accounting-core', 'packages/db', 'packages/shared'];

  execFileSync('rsync', ['-aR', '--exclude=.vite*', ...modules.map(p => p + '/node_modules'), path]);
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--logLevel', 'error'], {
    cwd: resolve(path, 'apps/web'),
  });

  return { path, sha256: hash.digest('hex') };
}

function psql(database, statement) {
  return execFileSync('psql', ['-XAt', '-d', `postgresql://${PGUSER}@${PGHOST}:${PGPORT}/${database}`,
    '-v', 'ON_ERROR_STOP=1', '-c', statement]).toString().trim();
}

export function dropShops() {
  for (const database of databases.reverse()) {
    psql('postgres', 'DROP DATABASE "' + database + '" WITH (FORCE)');
  }
}

async function clone(path, source) {
  const name = prefix + '_' + databases.length;

  psql('postgres', 'CREATE DATABASE "' + name + '" TEMPLATE "' + source + '"');
  databases.push(name);

  const { createDb, withTenantTx } = await import(path + '/packages/db/src/client.ts');
  const url = (user) => 'postgresql://' + user + '@127.0.0.1:' + PGPORT + '/' + name;
  const db = createDb(url('tezaccount_app:tezaccount_app_dev'));
  const adminDb = createDb(url(PGUSER));
  const close = () => Promise.all([db.$client.end(), adminDb.$client.end()]);

  return { name, db, adminDb, withTenantTx, close };
}

export async function seed(path) {
  const { ensureDemoShopSeeded } = await import(path + '/apps/api/src/modules/tenant/seed-demo-shop.ts');
  const { name, db, adminDb, withTenantTx, close } = await clone(path, 'tezaccount_e2e_release_base');

  assert.equal(psql(name, 'SELECT count(*) FROM organizations'), '0');
  const { orgId, ownerUserId } = await ensureDemoShopSeeded(adminDb, db);

  await withTenantTx(db, orgId, async tx => {
    await tx.execute(sql`
      INSERT INTO products(organization_id, code, name)
      SELECT ${orgId}, 'ZZ-' || n, 'Accessory ' || n FROM generate_series(1, 1000) n`);
    await tx.execute(sql`
      WITH parties AS (
        INSERT INTO customers(organization_id, account_number, business_name)
        SELECT ${orgId}, 'P-' || n, CASE WHEN n % 10 = 0 THEN 'Focus ' ELSE 'Trade ' END || n
        FROM generate_series(1, 2000) n RETURNING id, account_number
      )
      INSERT INTO sales_invoices(organization_id, customer_id, invoice_number, invoice_date,
        due_date, subtotal_minor, total_minor, balance_due_minor)
      SELECT ${orgId}, id, 'TEST-' || account_number || '-' || n, (current_date - n)::text,
        current_date::text, 10000, 10000, 10000 FROM parties CROSS JOIN generate_series(1, 10) n`);
  });
  await close();
  psql(name, 'ANALYZE customers; ANALYZE sales_invoices; ANALYZE products');

  return { name, orgId, ownerUserId, postgres: psql(name, 'SHOW server_version') };
}

export async function openShop(snapshot, fixture) {
  const { db, adminDb, withTenantTx, close } = await clone(snapshot.path, fixture.name);
  const { orgId, ownerUserId } = fixture;
  const src = snapshot.path + '/apps/api/src/';
  const { createApp } = await import(src + 'app.ts');
  const { listSalesInvoicesRegister } = await import(src + 'modules/sales/sales-register.service.ts');
  const server = createServer().listen(0, '127.0.0.1');

  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const session = { organizationId: orgId, actorId: ownerUserId, actorRole: 'owner', canOverrideWarranty: true, isOrgAdmin: true };
  const app = createApp({
    db, adminDb, nodeEnv: 'test', serveWebDist: true, corsOrigins: [origin], devFallbackSession: session,
  });

  server.on('request', getRequestListener(app.fetch));
  const settings = origin + '/api/settings/smart';
  const { preset, modules, preferences } = await (await fetch(settings)).json();
  const updated = await fetch(settings, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', origin },
    body: JSON.stringify({ preset, preferences, modules: { ...modules, pos: true } }),
  });

  assert.equal(updated.status, 200);

  return {
    origin,
    query: params => listSalesInvoicesRegister(db, orgId, params, session),
    verify: async count => {
      const { rows } = await withTenantTx(db, orgId, tx => tx.execute(sql`
        SELECT count(*)::int AS paid,
          (SELECT qty_remaining_base::int FROM stock_lots WHERE lot_code = 'ACC-BATCH-2611') AS stock
        FROM sales_invoices WHERE total_minor = 200000 AND balance_due_minor = 0
          AND paid_minor = total_minor AND journal_entry_id IS NOT NULL`));

      assert.deepEqual(rows, [{ paid: count, stock: 24 - count }]);
    },
    close: async () => {
      server.close();
      await close();
    },
  };
}
