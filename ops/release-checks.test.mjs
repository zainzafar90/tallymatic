import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkBackup } from './check-backup.mjs';
import { test } from 'node:test';
import { checkConfig, checkManifest, evaluate, health, initial, sample } from './release-checks.mjs';

test('reject the missing readiness setting from the original deployment', () => {
  assert.throws(() => checkConfig({ healthcheckPath: null }));
  assert.throws(() => checkConfig({ ...health, healthcheckType: 'TCP' }));
  checkConfig(health);
});

test('require service and database health, reject redirects, network errors and SPA fallbacks', async () => {
  for (const r of [new Response('HTML'), Response.json({ ok: true, db: 'down' }), new Response(null, { status: 502 })]) {
    assert.equal((await sample('https://example.test', async () => r)).ready, false);
  }

  assert.equal((await sample('https://example.test', async () => { throw new Error('Timeout'); })).ready, false);
  const up = await sample('https://example.test', async (url, opts) => {
    assert.equal(opts.redirect, 'error');
    assert.equal(url.pathname, '/api/health');

    return Response.json({ ok: true, db: 'up' }, { headers: { 'x-tezaccount-revision': 'new' } });
  });

  assert.deepEqual(up, { ready: true, revision: 'new' });
});

test('six failures at cutover stay visible after recovery and an old healthy revision cannot pass', () => {
  const events = [];
  let state = initial;

  for (const revision of ['old', null, null, null, null, null, null, 'old', 'new', 'new', 'new']) {
    state = evaluate(state, { ready: Boolean(revision), revision }, 'new');

    if (state.transition) {
      events.push(state.transition);
    }
  }

  assert.deepEqual(events, ['unavailable', 'recovered']);
  assert.equal(state.failures, 6);
  assert.equal(state.consecutive, 3);
});

test('reject the wrong environment, old, future, missing and damaged backups before cutover', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'test-backup-'));
  const now = Date.parse('2026-02-01T01:00Z');
  const file = 'staging-20260201T000000Z.dump.gpg';
  const backup = join(dir, file);

  t.after(() => rm(dir, { recursive: true }));
  await assert.rejects(checkBackup('staging', backup, now), /ENOENT/);
  await writeFile(backup, 'fixture');
  await writeFile(backup + '.sha256', createHash('sha256').update('fixture').digest('hex') + '  ' + file + '\n');
  await checkBackup('staging', backup, now);
  await assert.rejects(checkBackup('production', backup, now), /environment/);
  await assert.rejects(checkBackup('staging', backup, now + 1), /last hour/);
  await assert.rejects(checkBackup('staging', backup, now - 3600001), /last hour/);
  await writeFile(backup, 'corrupt');
  await assert.rejects(checkBackup('staging', backup, now), /checksum/);
});

test('observe a real dependency failure and recovery through the public HTTP contract', async t => {
  let ready = false;
  const server = createServer((req, res) => {
    res.writeHead(ready ? 200 : 503, { 'x-tezaccount-revision': 'candidate' });
    res.end(JSON.stringify({ ok: ready, db: ready ? 'up' : 'down' }));
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const down = evaluate(initial, await sample(origin), 'candidate');

  assert.equal(down.transition, 'unavailable');
  ready = true;
  const up = evaluate(down, await sample(origin), 'candidate');

  assert.equal(up.transition, 'recovered');
  assert.equal(up.failures, 1);
  assert.equal(up.consecutive, 1);
});

test('verify the actual Railway build and restart policy after migration', () => {
  const build = { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' };
  const deploy = { ...health, restartPolicyType: 'ON_FAILURE', restartPolicyMaxRetries: 5 };

  checkManifest({ build, deploy });
  assert.throws(() => checkManifest({ build: { ...build, builder: 'RAILPACK' }, deploy }));
  assert.throws(() => checkManifest({ build, deploy: { ...deploy, restartPolicyMaxRetries: 10 } }));
  assert.throws(() => checkManifest({ build, deploy: { ...deploy, healthcheckTimeout: 0 } }));
});
