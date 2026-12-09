import { describe, expect, it } from 'vitest';
import { createPostingSession } from './receive-payment-session';

function makeSession() {
  let n = 0;

  return createPostingSession(() => {
    n += 1;

    return `key-${n}`;
  });
}

describe('createPostingSession', () => {
  it('posts once on a double click', async () => {
    const session = makeSession();
    const keys: string[] = [];
    const post = async (key: string) => {
      keys.push(key);
      await Promise.resolve();

      return 'ok';
    };
    const [a, b] = await Promise.all([session.run('body', post), session.run('body', post)]);

    expect(keys).toEqual(['key-1']);
    expect(a).toBe('ok');
    expect(b).toBeUndefined();
  });

  it('reuses the key when an identical body is retried after failure', async () => {
    const session = makeSession();
    const keys: string[] = [];
    const failing = async (key: string): Promise<string> => {
      keys.push(key);
      throw new Error('network');
    };

    await expect(session.run('body', failing)).rejects.toThrow('network');
    await expect(session.run('body', failing)).rejects.toThrow('network');

    expect(keys).toEqual(['key-1', 'key-1']);
  });

  it('issues a new key when the body changes', async () => {
    const session = makeSession();
    const keys: string[] = [];
    const post = async (key: string) => {
      keys.push(key);

      return 'ok';
    };

    await session.run('a', post);
    await session.run('b', post);

    expect(keys).toEqual(['key-1', 'key-2']);
  });
});
