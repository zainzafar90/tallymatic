import { expect } from 'vitest';

export async function expectPgReject(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  let caught: unknown = null;

  try {
    await promise;
  } catch (err) {
    caught = err;
  }

  expect(caught).toBeTruthy();
  const record = caught as { message?: string; cause?: { message?: string } };
  const combined = `${record.message ?? ''} ${record.cause?.message ?? ''}`;
  expect(combined).toMatch(pattern);
}
