export interface SnapshotRow {
  sku: string;
  location: string;
  basis: 'onHand' | 'available';
  quantity: string;
  record: number;
}

export interface ShopifySnapshot {
  basis: SnapshotRow['basis'];
  locations: string[];
  total: number;
  select: (location: string) => SnapshotRow[] | null;
}

type ErrorKey = 'shopify.invalid' | 'shopify.tooLarge' | 'shopify.tooMany' | 'shopify.needSku' | 'shopify.headers';

export class SnapshotError extends Error {
  constructor(readonly key: ErrorKey = 'shopify.invalid') {
    super(key);
  }
}

export const maxSnapshotBytes = 15_000_000;
const selectedLimit = 50_000;
const metadata = new Set([
  'handle', 'title', 'sku', 'hs code', 'coo', 'bin name', 'variant packed length', 'variant packed width',
  'variant packed height', 'variant packed dimension unit',
]);

function* csvRecords(source: string) {
  let row: string[] = [];
  let start = 0;
  let quoted = false;
  let closed = false;

  for (let i = 0; i <= source.length; i++) {
    const ch = source[i] ?? '\n';

    if (i - start > 16_384) {
      throw new SnapshotError();
    }

    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      }

      continue;
    }

    if (ch !== ',' && ch !== '\r' && ch !== '\n') {
      if (closed || (ch === '"' && i !== start)) {
        throw new SnapshotError();
      }

      quoted = ch === '"';
      continue;
    }

    row.push(closed ? source.slice(start + 1, i - 1).replaceAll('""', '"') : source.slice(start, i));
    closed = false;

    if (row.length > 1024) {
      throw new SnapshotError('shopify.tooMany');
    }

    if (ch === '\r' && source[i + 1] === '\n') {
      i++;
    }

    start = i + 1;

    if (ch !== ',') {
      if (row.length > 1 || row[0]) {
        yield row;
      }

      row = [];
    }
  }

  if (quoted) {
    throw new SnapshotError();
  }
}

function readColumns(row: string[]) {
  const headers = row.map(value => value.trim().toLowerCase());
  const sku = headers.indexOf('sku');
  const location = headers.indexOf('location');
  const current = headers.indexOf('on hand (current)');
  const available = headers.indexOf('available');
  const readOnly = headers.indexOf('available (not editable)');
  const quantity = current >= 0 ? current : Math.max(available, readOnly);
  const wide = new Map<string, number>();

  if (sku < 0) {
    throw new SnapshotError('shopify.needSku');
  }

  if (new Set(headers).size !== headers.length || headers.includes('') || (available >= 0 && readOnly >= 0)) {
    throw new SnapshotError('shopify.headers');
  }

  if (location < 0) {
    headers.forEach((key, index) => {
      if (quantity >= 0 || /^(on hand|incoming|committed|unavailable|available)( |$)/.test(key)) {
        throw new SnapshotError('shopify.headers');
      }

      if (!metadata.has(key) && !/^option ?[123] (name|value)$/.test(key)) {
        wide.set(row[index] ?? '', index);
      }
    });

    if (!wide.size) {
      throw new SnapshotError('shopify.headers');
    }
  } else if (quantity < 0) {
    throw new SnapshotError('shopify.headers');
  }

  return { sku, location, quantity, current, wide, length: row.length };
}

function checkValue(value: string) {
  if (value.length > 256 || /[\r\n]/.test(value)) {
    throw new SnapshotError();
  }
}

export function parseShopifySnapshot(bytes: Uint8Array): ShopifySnapshot {
  if (bytes.byteLength > maxSnapshotBytes) {
    throw new SnapshotError('shopify.tooLarge');
  }

  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const records = csvRecords(source);
  const header = records.next().value;

  if (!header || source.includes('\0')) {
    throw new SnapshotError();
  }

  const columns = readColumns(header);
  const { wide, sku, location, quantity } = columns;
  const basis = columns.current >= 0 ? 'onHand' : 'available';
  const counts = new Map<string, number>();
  let total = 0;

  for (const name of wide.keys()) {
    checkValue(name);
  }

  for (const row of records) {
    if (row.length !== columns.length) {
      throw new SnapshotError();
    }

    checkValue(row[sku] ?? '');

    if (wide.size) {
      for (const index of wide.values()) {
        checkValue(row[index] ?? '');
      }
    } else {
      const name = row[location] ?? '';

      checkValue(name);
      checkValue(row[quantity] ?? '');
      const key = name.trim() ? name : '';

      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    if (++total > 250_000 || counts.size > 1000 || wide.size > 1000) {
      throw new SnapshotError('shopify.tooMany');
    }
  }

  if (!total) {
    throw new SnapshotError();
  }

  function select(name: string): SnapshotRow[] | null {
    const count = wide.size ? total : (counts.get(name) ?? 0) + (counts.get('') ?? 0);

    if (count > selectedLimit || !(wide.has(name) || counts.has(name)) || !name) {
      return null;
    }

    const rows: SnapshotRow[] = [];
    const index = wide.get(name) ?? quantity;
    const data = csvRecords(source);
    let record = 1;

    data.next();

    for (const row of data) {
      record++;
      const place = wide.size ? name : row[location] ?? '';

      if (!place.trim() || place === name) {
        rows.push({ sku: row[sku] ?? '', location: place, quantity: row[index]?.trim() ?? '', basis, record });
      }
    }

    return rows;
  }

  const locations = wide.size ? [...wide.keys()] : [...counts.keys()].filter(Boolean);

  return { basis, locations, total, select };
}
