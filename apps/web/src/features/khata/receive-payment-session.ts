import { ApiHttpError } from '../../app/http-client';

export interface PostingSession<R> {
  run: <T>(request: R, post: (request: R, idempotencyKey: string) => Promise<T>) => Promise<T | undefined>;
  hasPending: () => boolean;
  reset: () => void;
}

interface Snapshot<R> {
  request: R;
  key: string;
}

export function isAmbiguousFailure(error: unknown): boolean {
  if (!(error instanceof ApiHttpError)) {
    return true;
  }

  const unreadable = error.code === 'invalidJson' || error.code === 'emptyResponse';

  return error.status === 0 || error.status === 408 || error.status >= 500 || (unreadable && error.status < 400);
}

export function createPostingSession<R>(newKey: () => string = () => crypto.randomUUID()): PostingSession<R> {
  let snapshot: Snapshot<R> | null = null;
  let inFlight = false;

  return {
    async run(request, post) {
      if (inFlight) {
        return undefined;
      }

      const sent = snapshot ?? { request, key: newKey() };

      snapshot = sent;
      inFlight = true;

      try {
        const result = await post(sent.request, sent.key);

        snapshot = null;

        return result;
      } catch (error) {
        snapshot = isAmbiguousFailure(error) ? sent : null;
        throw error;
      } finally {
        inFlight = false;
      }
    },
    hasPending: () => snapshot !== null,
    reset() {
      snapshot = null;
    },
  };
}
