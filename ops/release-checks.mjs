import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

export const health = { healthcheckPath: '/api/health', healthcheckType: 'HTTP', healthcheckTimeout: 180 };

export function checkConfig(settings) {
  for (const [name, value] of Object.entries(health)) {
    assert.equal(settings[name], value, 'Railway readiness mismatch in ' + name);
  }
}

export function checkManifest(manifest) {
  const { build, deploy } = manifest;

  assert.equal(build.builder, 'DOCKERFILE');
  assert.equal(build.dockerfilePath, 'Dockerfile');
  assert.equal(deploy.healthcheckPath, health.healthcheckPath);
  assert.equal(deploy.healthcheckTimeout, health.healthcheckTimeout);
  assert.equal(deploy.restartPolicyType, 'ON_FAILURE');
  assert.equal(deploy.restartPolicyMaxRetries, 5);
}

export async function sample(origin, request = fetch) {
  try {
    const res = await request(new URL(health.healthcheckPath, origin), {
      redirect: 'error', signal: AbortSignal.timeout(5000), cache: 'no-store',
    });
    const ready = res.status === 200 && await res.json();

    if (ready.ok === true && ready.db === 'up') {
      return { ready: true, revision: res.headers.get('x-tezaccount-revision') };
    }

    return { ready: false, status: res.status };
  } catch {
    return { ready: false, status: 0 };
  }
}

export function evaluate(previous, probe, expected) {
  const current = probe.ready && probe.revision === expected;
  const transition = previous.down === !probe.ready ? null : (probe.ready ? 'recovered' : 'unavailable');

  return {
    down: !probe.ready, transition,
    failures: previous.failures + Number(!probe.ready),
    consecutive: current ? previous.consecutive + 1 : 0,
  };
}

export const initial = { down: false, transition: null, failures: 0, consecutive: 0 };

export async function watchRelease(origin, revision, deploy) {
  assert.match(revision, /^[a-f0-9]{40}$/);
  assert((await sample(origin)).ready, 'Previous service is unavailable');
  const controller = new AbortController();
  let result = initial;
  let count = 0;

  const probes = (async () => {
    while (!controller.signal.aborted) {
      const probe = await sample(origin);

      result = evaluate(result, probe, revision);
      count++;

      if (result.transition) {
        process.stdout.write(new Date().toISOString() + ' ' + result.transition + '\n');
      }

      await wait(2000);
    }
  })();

  try {
    await deploy();
    for (let i = 0; i < 45 && result.consecutive < 3; i++) {
      await wait(2000);
    }
  } finally {
    controller.abort();
    await probes;
    process.stdout.write(JSON.stringify({ count, ...result }) + '\n');
  }

  assert(result.consecutive >= 3, 'New revision was not consistently ready');
  assert.equal(result.failures, 0, 'Availability failed during deployment');
}
