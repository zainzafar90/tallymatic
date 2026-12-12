import { describe, expect, it } from 'vitest';
import { inflatedPdfStreams } from './pdf-text.helper.js';
import { toVisualPieces } from '../modules/pdf/pdf-bidi-text.helper.js';
import { renderUnicodeTabularPdfBuffer, type UnicodeTablePdfInput } from '../modules/pdf/unicode-tabular-pdf.helper.js';

interface DrawnRun {
  x: number;
  size: number;
  text: string;
}

const BLANK_PAGE: UnicodeTablePdfInput = {
  title: '', subtitle: '', summary: '', emptyText: '', pageLabel: () => '', columns: [], rows: [], rtl: true,
};

function naskhGlyphMap(streams: string[]): Map<string, string> {
  const cmaps = streams.filter((s) => s.includes('beginbfrange'));
  const glyphs = new Map<string, string>();

  expect(cmaps.length).toBeLessThanOrEqual(1);

  for (const [, start = '0', list = ''] of (cmaps[0] ?? '').matchAll(/<([0-9a-f]{4})> <[0-9a-f]{4}> \[([^\]]*)\]/g)) {
    [...list.matchAll(/<([0-9a-f]+)>/g)].forEach((code, i) => {
      glyphs.set((parseInt(start, 16) + i).toString(16).padStart(4, '0'), String.fromCodePoint(parseInt(code[1] ?? '0', 16)));
    });
  }

  return glyphs;
}

function drawnRuns(pdf: Buffer): DrawnRun[] {
  const raw = pdf.toString('latin1');
  const streams = inflatedPdfStreams(pdf);
  const glyphs = naskhGlyphMap(streams);
  const naskhObj = raw.match(/(\d+) 0 obj\n<<\n\/Type \/Font\n\/Subtype \/Type0\n\/BaseFont \/[A-Z]{6}\+NotoNaskhArabic-Regular/)?.[1];
  const naskhFont = raw.match(new RegExp(`/(F\\d+) ${naskhObj} 0 R`))?.[1];
  const textOps = /1 0 0 1 ([\d.-]+) [\d.-]+ Tm\n\/(F\d+) ([\d.]+) Tf\n\[([^\]]*)\] TJ/g;

  return streams.flatMap((stream) =>
    [...stream.matchAll(textOps)].map(([, x = '0', font, size = '0', body = '']) => {
      const hex = [...body.matchAll(/<([0-9a-f]+)>/g)].map((m) => m[1] ?? '').join('');
      const units = font === naskhFont ? (hex.match(/.{4}/g) ?? []).map((g) => glyphs.get(g) ?? '?') : (hex.match(/.{2}/g) ?? []).map((b) => String.fromCharCode(parseInt(b, 16)));

      return { x: Number(x), size: Number(size), text: units.join('') };
    })
  );
}

async function renderCell(value: string, rtl = true): Promise<string> {
  const pdf = await renderUnicodeTabularPdfBuffer({ ...BLANK_PAGE, rtl, columns: [{ key: 'v', label: '#', type: 'string' }], rows: [{ v: value }] });

  return drawnRuns(pdf).map((run) => run.text).join('');
}

describe('PDF bidi: numbers and brackets', () => {
  it('keeps Eastern Urdu digits in LTR order with the Naskh font', async () => {
    expect(toVisualPieces('۱۲۳۴۵۶').every((piece) => piece.arabic)).toBe(true);
    expect(await renderCell('۱۲۳۴۵۶')).toContain('۱۲۳۴۵۶');
  });

  it('keeps Arabic-Indic digits and separators in LTR order', async () => {
    expect(await renderCell('٠١٢٣')).toContain('٠١٢٣');
    expect(await renderCell('رقم ۱٬۲۳۴٫۵۰')).toContain('۱٬۲۳۴٫۵۰');
  });

  it('keeps Arabic-comma grouped amounts in LTR order', async () => {
    expect(toVisualPieces('۱۲۳،۴۵۶').every((piece) => piece.arabic)).toBe(true);
    expect(await renderCell('۱۲۳،۴۵۶')).toContain('۱۲۳،۴۵۶');
    expect(await renderCell('-۱۲۳،۴۵۶')).toContain('-۱۲۳،۴۵۶');
  });

  it('keeps a prose Arabic comma in RTL with Naskh', () => {
    expect(toVisualPieces('سلام، دنیا')).toEqual([{ text: 'سلام، دنیا', arabic: true }]);
  });

  it('keeps a signed Eastern amount sign on the left', async () => {
    expect(await renderCell('کل: -۱۲,۳۴۵.۶۰')).toContain('-۱۲,۳۴۵.۶۰ :');
  });

  it('resolves matched brackets around an embedded LTR run', async () => {
    expect(toVisualPieces('اردو: A/B (X-12)')).toEqual([
      { text: 'A/B (X-12)', arabic: false },
      { text: ' ', arabic: true },
      { text: ':', arabic: false },
      { text: 'اردو', arabic: true },
    ]);
    expect(await renderCell('اردو: A/B (X-12)')).toContain('A/B (X-12) :ودرا');
  });

  it('mirrors brackets that resolve RTL', () => {
    expect(toVisualPieces('نقد (Cash)').map((piece) => piece.text).join('')).toBe('(Cash)نقد ');
    expect(toVisualPieces('A (اردو) B').map((piece) => piece.text).join('')).toBe('B (اردو) A');
  });
});

describe('PDF numeric cells', () => {
  it('fits the complete voucher inside a narrow Roman Urdu cell', async () => {
    const number = 'SI-WAREHOUSE-2627-00012345';
    const columns = [{ key: 'number', label: 'Voucher #' }, ...Array.from({ length: 16 }, (_, i) => ({ key: 'm' + i, label: '#' }))];
    const pdf = await renderUnicodeTabularPdfBuffer({ ...BLANK_PAGE, rtl: false, columns, rows: [{ number, m0: 'Next' }] }, 'a4Portrait');
    const runs = drawnRuns(pdf);
    const voucher = runs.find(run => run.text === number);
    const next = runs.find(run => run.text === 'Next');

    expect(voucher).toBeDefined();
    expect(voucher?.size).toBeLessThan(7.5);
    expect(voucher?.size).toBeGreaterThan(4);
    expect(next?.x).toBeGreaterThan(90);
  });

  it('shrinks a wide negative amount to fit a 12-column Roman pivot cell', async () => {
    const columns = Array.from({ length: 12 }, (_, i) => ({ key: `m${i}`, label: '#', type: 'number' as const }));
    const pdf = await renderUnicodeTabularPdfBuffer({ ...BLANK_PAGE, rtl: false, columns, rows: [{ m0: -1234567890123.45 }] });
    const amount = drawnRuns(pdf).find((run) => run.text === '-1234567890123.45');
    const cellLeft = 32 + 4;

    expect(amount).toBeDefined();
    expect(amount?.size).toBeLessThan(7.5);
    expect(amount?.x).toBeGreaterThanOrEqual(cellLeft - 0.001);
  });
});

describe('PDF event loop', () => {
  it('does not starve timers while rendering 1,500 localized rows', async () => {
    const columns = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key) => ({ key, label: 'کالم', type: key === 'g' ? 'number' as const : 'string' as const }));
    const rows = Array.from({ length: 1500 }, (_, i) => ({ a: `گاہک ${i}`, b: 'سیلز انوائس', c: 'ادا شدہ', d: 'کراچی', e: 'نقد (Cash)', f: `INV-${i}`, g: -1250.5 - i }));

    /* exclude one-time JIT and font warmup */
    await renderUnicodeTabularPdfBuffer({ ...BLANK_PAGE, title: 'رپورٹ', columns, rows: rows.slice(0, 50) });

    let last = performance.now();
    let maxGap = 0;
    const timer = setInterval(() => {
      const now = performance.now();

      maxGap = Math.max(maxGap, now - last);
      last = now;
    }, 5);

    const pdf = await renderUnicodeTabularPdfBuffer({ ...BLANK_PAGE, title: 'رپورٹ', columns, rows });

    clearInterval(timer);

    expect(pdf.toString('latin1').startsWith('%PDF-')).toBe(true);
    expect(maxGap).toBeLessThan(100);
  }, 30_000);
});
