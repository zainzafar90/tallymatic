export interface PostingSession {
  run: <T>(body: string, post: (idempotencyKey: string) => Promise<T>) => Promise<T | undefined>;
}

export function createPostingSession(newKey: () => string = () => crypto.randomUUID()): PostingSession {
  let key = newKey();
  let lastBody: string | null = null;
  let inFlight = false;

  return {
    async run(body, post) {
      if (inFlight) {
        return undefined;
      }

      if (lastBody !== null && body !== lastBody) {
        key = newKey();
      }

      lastBody = body;
      inFlight = true;

      try {
        return await post(key);
      } finally {
        inFlight = false;
      }
    },
  };
}
