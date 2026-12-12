import { inflateSync } from 'node:zlib';

export function extractPdfText(bytes: Buffer) {
  const streamText = [...bytes.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
    .map((m) => inflateSync(Buffer.from(m[1] ?? '', 'latin1')).toString('latin1'))
    .join('\n');

  return [...streamText.matchAll(/\[([^\]]*)\] TJ/g)]
    .map((m) => [...(m[1] ?? '').matchAll(/<([0-9a-f]+)>/gi)].map((h) => Buffer.from(h[1] ?? '', 'hex').toString('latin1')).join(''))
    .join(' ').replace(/\s+/g, ' ').trim();
}
