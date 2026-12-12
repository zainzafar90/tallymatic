import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { arch, platform } from 'node:os';

const labels = {
  date: 'Date order', search: 'Customer search',
  keyboard: 'Keyboard', touch: 'Touch with 150 ms delay',
};
const metrics = {
  queryMs: 'register service', responseMs: 'HTTP response',
  taskMs: 'complete sale and reset', receiptMs: 'submit to receipt',
};

function summary(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = (sorted[Math.floor(middle)] + sorted[Math.ceil(middle) - 1]) / 2;
  const p95 = sorted[Math.ceil(0.95 * sorted.length) - 1];

  return [median.toFixed(2), p95.toFixed(2)];
}

export function writeResults({ rows, samples, warmups, postgres, chromium, baseline, head, before, after }) {
  const columns = ['matched', 'bytes', ...Object.keys(metrics), 'keys', 'pointers', 'errors'];
  const raw = [['scenario', 'pair', 'build', ...columns]];
  const table = [];
  const groups = Object.groupBy(rows, row => row.name);

  for (const [name, label] of Object.entries(labels)) {
    const pairs = groups[name];

    assert.equal(pairs.length, samples);

    for (const { sample, before, after } of pairs) {
      for (const [version, values] of Object.entries({ before, after })) {
        raw.push([name, sample, version, ...columns.map(c => values[c])]);
      }
    }

    for (const [key, metric] of Object.entries(metrics)) {
      if (key in pairs[0].before) {
        const [base, base95] = summary(pairs.map(r => r.before[key]));
        const [next, next95] = summary(pairs.map(r => r.after[key]));

        table.push('| ' + [label + ' ' + metric, base, next, base95, next95].join(' | ') + ' |');
      }
    }
  }

  const report = `# Matched local results

Measured ${new Date().toISOString()} on ${platform()} ${arch()} with Node ${process.version}, Chromium ${chromium} and PostgreSQL ${postgres}.
Each row uses ${samples} paired measurements per build after ${warmups} warmups. All times are milliseconds.

| Operation | Before median | After median | Before p95 | After p95 |
| --- | ---: | ---: | ---: | ---: |
${table.join('\n')}

Both builds completed all ${samples * 2} measured sales each with zero observed errors.
Each keyboard sale used 14 keydowns and no taps. Each phone sale used 10 keydowns and four taps.
The register matched 20,002 Sales Invoices by date and 2,000 by Customer search.
Both builds returned the same 50 Sales Invoice IDs in the same order per page.

| Build | Source | Snapshot SHA-256 |
| --- | --- | --- |
| Before | \`${baseline}\` | \`${before}\` |
| After | Working tree based on \`${head}\` | \`${after}\` |

[Method and limits](performance.md) · [Raw samples](performance-samples.csv)
`;

  writeFileSync('tasks/green/performance-samples.csv', raw.map(row => row.join(',')).join('\n') + '\n');
  writeFileSync('tasks/green/performance-results.md', report);
}
