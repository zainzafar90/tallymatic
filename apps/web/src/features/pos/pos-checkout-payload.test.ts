import { afterEach, describe, expect, it, vi } from 'vitest';
import { setActiveBranchId } from '../../app/active-branch';
import { ApiHttpError } from '../../app/http-client';
import { postPosCheckout, type PosCheckoutPayload } from './pos.api';
import { EMPTY_POS_DRAFT } from './pos-cart-storage';
import { buildPosCheckoutPayload, freezeSubmittedSale, isDefinitivePosClientError, isInvalidPosTender } from './pos-checkout-payload';

const payload: PosCheckoutPayload = { saleDate: '2026-12-09', paymentMode: 'cash', clientOfflineId: 'sale-1', lines: [] };
const build = () => ({ payload, summaryTotal: 10 });
const cart = [{ productId: 'p1', name: 'Cable', unitPrice: 1000, qty: 2 }];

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

describe('buildPosCheckoutPayload credit modes', () => {
  it('omits saleType and overrideCreditLimit on paid sales for idempotency compatibility', () => {
    const out = buildPosCheckoutPayload({ ...EMPTY_POS_DRAFT, bankAccountCode: '110201', tendered: '2000' }, cart, '2026-12-09', 'id-1', true);

    expect('saleType' in out).toBe(false);
    expect('overrideCreditLimit' in out).toBe(false);
    expect('notes' in out).toBe(false);
    expect('priceListId' in out).toBe(false);
    expect(out.bankAccountCode).toBe('110201');
    expect(out.tenderedMajor).toBe('2000');

    const withNote = buildPosCheckoutPayload({ ...EMPTY_POS_DRAFT, notes: '  ep asad  ' }, cart, '2026-12-09', 'id-note');
    const withStandardTier = buildPosCheckoutPayload({ ...EMPTY_POS_DRAFT, priceListId: 'standard' }, cart, '2026-12-09', 'id-std');
    const withDealerTier = buildPosCheckoutPayload(
      { ...EMPTY_POS_DRAFT, priceListId: '11111111-1111-1111-1111-111111111111' },
      cart,
      '2026-12-09',
      'id-dlr'
    );

    expect(withNote.notes).toBe('ep asad');
    expect(withStandardTier.priceListId).toBeNull();
    expect(withDealerTier.priceListId).toBe('11111111-1111-1111-1111-111111111111');
  });

  it('omits tenderedMajor and bankAccountCode for full credit sales', () => {
    const out = buildPosCheckoutPayload(
      { ...EMPTY_POS_DRAFT, customerId: 'c1', saleType: 'credit', bankAccountCode: '110201', tendered: '' },
      cart,
      '2026-12-09',
      'id-2',
      true
    );

    expect(out.saleType).toBe('credit');
    expect(out.overrideCreditLimit).toBe(true);
    expect(out.tenderedMajor).toBeUndefined();
    expect(out.bankAccountCode).toBeUndefined();
  });

  it('includes tenderedMajor and bankAccountCode for partial credit sales', () => {
    const out = buildPosCheckoutPayload(
      { ...EMPTY_POS_DRAFT, customerId: 'c1', saleType: 'credit', paymentMode: 'card', bankAccountCode: '110202', tendered: '500' },
      cart,
      '2026-12-09',
      'id-3',
      false
    );

    expect(out.saleType).toBe('credit');
    expect(out.overrideCreditLimit).toBeUndefined();
    expect(out.paymentMode).toBe('card');
    expect(out.bankAccountCode).toBe('110202');
    expect(out.tenderedMajor).toBe('500');
  });

  it('passes malformed non-empty credit tender through so it is never silently dropped to zero', () => {
    const commaOut = buildPosCheckoutPayload(
      { ...EMPTY_POS_DRAFT, customerId: 'c1', saleType: 'credit', bankAccountCode: '110201', tendered: '1,000' },
      cart,
      '2026-12-09',
      'id-4'
    );
    const zeroOut = buildPosCheckoutPayload(
      { ...EMPTY_POS_DRAFT, customerId: 'c1', saleType: 'credit', bankAccountCode: '110201', tendered: '0.00' },
      cart,
      '2026-12-09',
      'id-5'
    );

    expect(commaOut.tenderedMajor).toBe('1,000');
    expect(zeroOut.tenderedMajor).toBeUndefined();
    expect(isInvalidPosTender('1,000')).toBe(true);
    expect(isInvalidPosTender('500/-')).toBe(true);
    expect(isInvalidPosTender('-50')).toBe(true);
    expect(isInvalidPosTender('500.25')).toBe(false);
    expect(isInvalidPosTender('')).toBe(false);
  });
});

describe('isDefinitivePosClientError', () => {
  it('returns true only for definitive 4xx validation/auth errors and false for 408/409/429/5xx/network', () => {
    expect(isDefinitivePosClientError(new ApiHttpError('Credit limit', 400))).toBe(true);
    expect(isDefinitivePosClientError(new ApiHttpError('Unauthorized', 401))).toBe(true);
    expect(isDefinitivePosClientError(new ApiHttpError('Forbidden', 403))).toBe(true);
    expect(isDefinitivePosClientError(new ApiHttpError('Not found', 404))).toBe(true);
    expect(isDefinitivePosClientError(new ApiHttpError('Timeout', 408))).toBe(false);
    expect(isDefinitivePosClientError(new ApiHttpError('Conflict', 409))).toBe(false);
    expect(isDefinitivePosClientError(new ApiHttpError('Rate limit', 429))).toBe(false);
    expect(isDefinitivePosClientError(new ApiHttpError('Server', 500))).toBe(false);
    expect(isDefinitivePosClientError(new ApiHttpError('Network', 0))).toBe(false);
    expect(isDefinitivePosClientError(new Error('Boom'))).toBe(false);
  });
});
