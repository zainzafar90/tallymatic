import { deflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { extractPdfText } from './pdf-text.helper.js';

it.each(['\n', '\r\n'])('preserves a compressed trailing carriage return before %j', newline => {
  const stream = deflateSync('[<53313233>] TJ\n%V');
  const header = ['1 0 obj', '<<', '/Length ' + stream.length, '/Filter /FlateDecode', '>>', 'stream', ''].join(newline);
  const pdf = Buffer.concat([Buffer.from(header), stream, Buffer.from(newline + 'endstream\nendobj\n')]);

  expect(stream.at(-1)).toBe(0x0d);
  expect(extractPdfText(pdf)).toBe('S123');
});
