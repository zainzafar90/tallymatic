import { afterEach, describe, expect, it, vi } from 'vitest';
import { setActiveBranchId } from '../../app/active-branch';
import { postPosCheckout, type PosCheckoutPayload } from './pos.api';

const payload: PosCheckoutPayload = {
  saleDate: '2026-12-09',
  paymentMode: 'cash',
  clientOfflineId: 'sale-1',
  lines: [],
};

function stubFetch() {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{"ok":true}', { status: 200 }));

  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
}

function sentBranch(fetchMock: ReturnType<typeof stubFetch>): string | null {
  const init = fetchMock.mock.calls[0]?.[1];

  return new Headers(init?.headers).get('X-Branch-Id');
}

afterEach(() => {
  setActiveBranchId(null, false);
  vi.unstubAllGlobals();
});

describe('postPosCheckout branch header', () => {
  it('sends the currently selected branch when none is given', async () => {
    const fetchMock = stubFetch();

    setActiveBranchId('current', false);
    await postPosCheckout(payload);

    expect(sentBranch(fetchMock)).toBe('current');
  });

  it('replays a queued sale at its own branch, not the selected one', async () => {
    const fetchMock = stubFetch();

    setActiveBranchId('current', false);
    await postPosCheckout(payload, 'queued-branch');

    expect(sentBranch(fetchMock)).toBe('queued-branch');
  });

  it('sends no header for legacy sales without a branch', async () => {
    const fetchMock = stubFetch();

    setActiveBranchId('current', false);
    await postPosCheckout(payload, null);

    expect(sentBranch(fetchMock)).toBeNull();
  });
});
