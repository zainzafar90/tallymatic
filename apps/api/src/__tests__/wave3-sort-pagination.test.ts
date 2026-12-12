import { describe, expect, it } from 'vitest';
import { products } from '@tezaccount/db';
import { desc, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { buildAllowlistedOrder } from '../infra/list-sort.helper.js';
import { buildSearchTextTokenSql, parseListPageQuery } from '../infra/pagination.helper.js';

const dialect = new PgDialect();

describe('Wave 3: allowlisted sorting & pagination parser', () => {
  const fallback = [desc(products.createdAt), desc(products.id)];
  const map = {
    name: products.name,
    salePrice: products.salePriceMinor,
  };

  it('rejects prototype keys and unknown keys by falling back cleanly', () => {
    expect(buildAllowlistedOrder({ map, sortBy: 'constructor', sortDir: 'asc', fallback, tieBreaker: products.id })).toBe(fallback);
    expect(buildAllowlistedOrder({ map, sortBy: '__proto__', sortDir: 'desc', fallback, tieBreaker: products.id })).toBe(fallback);
    expect(buildAllowlistedOrder({ map, sortBy: 'toString', sortDir: 'asc', fallback, tieBreaker: products.id })).toBe(fallback);
    expect(buildAllowlistedOrder({ map, sortBy: 'purchaseCost', sortDir: 'desc', fallback, tieBreaker: products.id })).toBe(fallback);
    expect(buildAllowlistedOrder({ map, sortBy: undefined, sortDir: 'asc', fallback, tieBreaker: products.id })).toBe(fallback);
  });

  it('emits NULLS LAST and deterministic tie-breaker SQL for allowlisted columns', () => {
    const orderDesc = buildAllowlistedOrder({ map, sortBy: 'salePrice', sortDir: 'desc', fallback, tieBreaker: products.id });
    const orderAsc = buildAllowlistedOrder({ map, sortBy: 'name', sortDir: 'asc', fallback, tieBreaker: products.id });
    const descSql = orderDesc.map((clause) => dialect.sqlToQuery(clause).sql).join(', ');
    const ascSql = orderAsc.map((clause) => dialect.sqlToQuery(clause).sql).join(', ');

    expect(descSql).toContain('DESC NULLS LAST');
    expect(descSql).toContain('"products"."id" desc');
    expect(ascSql).toContain('ASC NULLS LAST');
    expect(ascSql).toContain('"products"."id" asc');
  });

  it('matches a non-null date index with the same deterministic direction for ties', () => {
    for (const sortDir of ['asc', 'desc'] as const) {
      const order = buildAllowlistedOrder({ map: { date: products.createdAt }, sortBy: 'date', sortDir, fallback, tieBreaker: products.id });

      expect(order.map(clause => dialect.sqlToQuery(clause).sql)).toEqual([
        '"products"."created_at" ' + sortDir, '"products"."id" ' + sortDir,
      ]);
    }
  });

  it('accepts signed exact bounds, enforcing minor units and document order', () => {
    expect(parseListPageQuery({ minBalance: '-1.02', maxBalance: '-1.01' }).isActive).toBe(true);
    expect(parseListPageQuery({ numberFrom: 'kv-0001', numberTo: 'KV-0001' }).isActive).toBe(true);
    expect(() => parseListPageQuery({ minAmount: '9007199254740992.02', maxAmount: '9007199254740992.01' })).toThrow();
    expect(() => parseListPageQuery({ minAmount: '0.001' })).toThrow();
    expect(() => parseListPageQuery({ numberFrom: 'Kv-003', numberTo: 'KV-002' })).toThrow();
  });

  it('parses sort/filter/tab query parameters and rejects unsafe sortBy values', () => {
    const parsed = parseListPageQuery({
      limit: '25',
      offset: '50',
      sortBy: 'salePrice',
      sortDir: 'desc',
      tab: 'payments',
      paymentMode: 'online_wallet',
      q: 'tauheed cash',
    });

    expect(parsed).toMatchObject({
      limit: 25,
      offset: 50,
      sortBy: 'salePrice',
      sortDir: 'desc',
      tab: 'payments',
      paymentMode: 'online_wallet',
      q: 'tauheed cash',
      isActive: true,
    });

    expect(() => parseListPageQuery({ sortBy: 'name; DROP TABLE products' })).toThrow('Invalid pagination or filter query parameters');
    expect(() => parseListPageQuery({ sortDir: 'sideways' })).toThrow('Invalid pagination or filter query parameters');
    expect(() => parseListPageQuery({ tab: 'invalid_tab' })).toThrow('Invalid pagination or filter query parameters');
  });

  it('builds escaped multi-token search SQL using static allowlisted column identifiers', () => {
    expect(buildSearchTextTokenSql('   ', 'p.search_text')).toBeUndefined();

    const expr = buildSearchTextTokenSql('100% glass_pro', 'p.search_text');

    expect(expr).toBeDefined();

    const compiled = dialect.sqlToQuery(expr ?? sql`TRUE`);

    expect(compiled.sql).toContain('p.search_text LIKE');
    expect(compiled.params).toEqual(['%100\\%%', '%glass\\_pro%']);
  });
});
