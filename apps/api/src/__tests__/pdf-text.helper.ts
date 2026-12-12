import { inflateSync } from 'node:zlib';

export function inflatedPdfStreams(bytes: Buffer): string[] {
  const raw = bytes.toString('latin1');
  const header = /<<([^<>]+)>>\s*stream\r?\n/g;
  const streams: string[] = [];

  for (let match = header.exec(raw); match; match = header.exec(raw)) {
    const dictionary = match[1] ?? '';
    const length = dictionary.match(/\/Length\s+(\d+)\b/)?.[1];

    if (!length) {
      continue;
    }

    const start = header.lastIndex;

    header.lastIndex += Number(length);

    if (/\/Filter\s*\/FlateDecode\b/.test(dictionary)) {
      streams.push(inflateSync(bytes.subarray(start, header.lastIndex)).toString('latin1'));
    }
  }

  return streams;
}

export function extractPdfText(bytes: Buffer) {
  const streamText = inflatedPdfStreams(bytes).join('\n');

  return [...streamText.matchAll(/\[([^\]]*)\] TJ/g)]
    .map((m) => [...(m[1] ?? '').matchAll(/<([0-9a-f]+)>/gi)].map((h) => Buffer.from(h[1] ?? '', 'hex').toString('latin1')).join(''))
    .join(' ').replace(/\s+/g, ' ').trim();
}
