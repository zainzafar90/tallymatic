import { afterEach, describe, expect, it, vi } from 'vitest';
import { setActiveBranchId } from '../../app/active-branch';
import { postPosCheckout, type PosCheckoutPayload } from './pos.api';
import { freezeSubmittedSale } from './pos-checkout-payload';

const payload: PosCheckoutPayload = { saleDate: '2026-12-09', paymentMode: 'cash', clientOfflineId: 'sale-1', lines: [] };
const build = () => ({ payload, summaryTotal: 10 });

afterEach(() => {
  setActiveBranchId(null, false);
  vi.unstubAllGlobals();
});

describe('freezeSubmittedSale', () => {
  it('stamps the branch selected at submit time', () => {
    expect(freezeSubmittedSale(null, build, 'branch-2').branchId).toBe('branch-2');
    expect(freezeSubmittedSale(null, build, null).branchId).toBeNull();
  });

  it('keeps the first branch on retry even after the selection changes', async () => {
    const first = freezeSubmittedSale(null, build, 'branch-2');
    const retry = freezeSubmittedSale(first, build, 'branch-3');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{"ok":true}', { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);
    setActiveBranchId('branch-3', false);
    await postPosCheckout(retry.payload, retry.branchId);

    expect(retry.branchId).toBe('branch-2');
    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('X-Branch-Id')).toBe('branch-2');
  });
});
