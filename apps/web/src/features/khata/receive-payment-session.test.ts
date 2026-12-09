import { describe, expect, it } from 'vitest';
import { ApiHttpError } from '../../app/http-client';
import { createPostingSession } from './receive-payment-session';

function makeSession() {
  let n = 0;

  return createPostingSession<string>(() => {
    n += 1;

    return `key-${n}`;
  });
}

const networkError = () => new ApiHttpError('Network error', 0, { code: 'networkError', params: { status: 0 } });

describe('createPostingSession', () => {
  it('posts once on a double click', async () => {
    const session = makeSession();
    const keys: string[] = [];
    const post = async (_request: string, key: string) => {
      keys.push(key);
      await Promise.resolve();

      return 'ok';
    };
    const [a, b] = await Promise.all([session.run('body', post), session.run('body', post)]);

    expect(keys).toEqual(['key-1']);
    expect(a).toBe('ok');
    expect(b).toBeUndefined();
  });

  it('retries the frozen request and key after a lost response, even if the form changed', async () => {
    const session = makeSession();
    const sent: Array<[string, string]> = [];
    const lost = async (request: string, key: string): Promise<string> => {
      sent.push([request, key]);
      throw networkError();
    };
    const ok = async (request: string, key: string) => {
      sent.push([request, key]);

      return 'ok';
    };

    await expect(session.run('bill-A', lost)).rejects.toThrow();
    expect(session.hasPending()).toBe(true);
    await expect(session.run('bill-B', ok)).resolves.toBe('ok');

    expect(sent).toEqual([['bill-A', 'key-1'], ['bill-A', 'key-1']]);
    expect(session.hasPending()).toBe(false);
  });

  it('keeps the snapshot on a 5xx and clears it on a definite 4xx', async () => {
    const session = makeSession();
    const keys: string[] = [];
    const fail = (status: number) => async (_request: string, key: string): Promise<string> => {
      keys.push(key);
      throw new ApiHttpError('nope', status);
    };

    await expect(session.run('a', fail(503))).rejects.toThrow();
    await expect(session.run('a', fail(422))).rejects.toThrow();
    expect(session.hasPending()).toBe(false);
    await expect(session.run('b', fail(422))).rejects.toThrow();

    expect(keys).toEqual(['key-1', 'key-1', 'key-2']);
  });

  it('start over drops the snapshot and issues a new key', async () => {
    const session = makeSession();
    const keys: string[] = [];
    const post = async (_request: string, key: string): Promise<string> => {
      keys.push(key);
      throw networkError();
    };

    await expect(session.run('a', post)).rejects.toThrow();
    session.reset();
    await expect(session.run('a', post)).rejects.toThrow();

    expect(keys).toEqual(['key-1', 'key-2']);
  });
});
