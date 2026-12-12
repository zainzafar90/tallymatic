import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { checkBackup } from './check-backup.mjs';
import { health, checkConfig, watchRelease, sample } from './release-checks.mjs';

const exec = promisify(execFile);
const [command, environment, project, service, origin] = process.argv.slice(2);

assert(['inspect', 'configure', 'deploy'].includes(command));
assert(['staging', 'production'].includes(environment));
assert(project && service && new URL(origin).origin === origin && origin.startsWith('https://'));

async function railway(args, cwd) {
  const { stdout } = await exec('railway', args, { cwd, timeout: 90000, maxBuffer: 8388608 });

  return stdout;
}

const target = ['--project', project, '--environment', environment];
const status = JSON.parse(await railway(['status', ...target, '--json']));
const env = status.environments.edges.map(edge => edge.node).find(e => e.name === environment);
const app = env?.serviceInstances.edges.map(edge => edge.node).find(s => s.serviceName === service);

assert(status.id === project && app?.serviceId, 'Confirm project and service');
assert([...app.domains.customDomains, ...app.domains.serviceDomains]
  .some(d => d.domain === new URL(origin).hostname), 'Origin does not match the service');

async function api(query, input) {
  const variables = JSON.stringify({ e: env.id, s: app.serviceId, input });
  const response = JSON.parse(await railway(['api', query, '--variables', variables, '--compact']));

  assert(!response.errors && response.data, 'Railway request failed');

  return response.data;
}

async function config() {
  const response = await api('query($e:String!,$s:String!){serviceInstance(environmentId:$e,serviceId:$s){healthcheckPath healthcheckType healthcheckTimeout}}');

  return response.serviceInstance;
}

async function latest() {
  const deployments = JSON.parse(await railway(['deployment', 'list', ...target, '--service', service, '--limit', '1', '--json']));

  return deployments[0];
}

async function deploy() {
  const { stdout } = await exec('git', ['rev-parse', 'HEAD']);
  const sha = stdout.trim();
  await checkBackup(environment, process.env.BACKUP_PATH);
  const previous = await latest();

  assert.equal(previous.status, 'SUCCESS');
  assert.equal(previous.id, app.latestDeployment.id);
  assert.equal((await exec('git', ['status', '--porcelain', '--untracked-files=no'])).stdout, '');
  const dir = await mkdtemp(join(tmpdir(), 'tez-release-'));
  const message = 'TezAccount ' + sha;

  try {
    const archive = join(dir, 'source.tar');

    await exec('git', ['archive', '--output', archive, sha, '--', 'Dockerfile', '.dockerignore', 'railway.json',
      'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', 'apps', 'packages', 'ops']);
    await exec('tar', ['-xf', archive, '-C', dir]);
    await rm(archive);
    await writeFile(join(dir, 'ops', 'REVISION'), sha + '\n', { flag: 'wx' });
    await watchRelease(origin, sha, async () => {
      await railway(['up', ...target, '--service', service, '--detach', '--message', message], dir);

      for (let attempt = 0; attempt < 90; attempt++) {
        await wait(6000);
        const d = await latest();

        if (d.id === previous.id) {
          continue;
        }

        assert.equal(d.meta.cliMessage, message, 'A different release took over');
        process.stdout.write(new Date().toISOString() + ' ' + d.status + '\n');

        if (d.status === 'SUCCESS') {
          assert.equal(d.meta.serviceManifest.deploy.healthcheckPath, health.healthcheckPath);
          checkConfig(await config());

          return;
        }

        assert(!['CRASHED', 'REMOVED', 'SKIPPED', 'FAILED'].includes(d.status), 'Release failed');
      }

      throw new Error('Release timed out');
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const current = await config();

process.stdout.write(JSON.stringify({ environment, service, current }) + '\n');

if (command === 'configure') {
  assert.equal(app.latestDeployment.status, 'SUCCESS');
  assert((await sample(origin)).ready);

  if (Object.entries(health).some(([key, val]) => current[key] !== val)) {
    const applied = await api('mutation($e:String!,$s:String!,$input:ServiceInstanceUpdateInput!){serviceInstanceUpdate(environmentId:$e,serviceId:$s,input:$input)}', health);

    assert(applied.serviceInstanceUpdate);
  }

  checkConfig(await config());
  process.stdout.write('HTTP readiness confirmed\n');
} else if (command === 'deploy') {
  checkConfig(current);
  await deploy();
}
