import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

const ROOT = process.cwd();
const SCAN_ROOTS = ['packages', 'apps'];
const STATIC_CATALOG_ALLOWLIST = new Set([
  'packages/shared/src/currencies.ts',
  'packages/shared/src/report-registry.ts',
]);
const FORBIDDEN_WEB_ROOT_DIRS = new Set(['utils', 'helpers', 'hooks', 'lib', 'types']);
const MAX_LINES = 220;

const errors = [];

function isTestFile(rel) {
  return rel.includes('/__tests__/') || rel.endsWith('.test.ts') || rel.endsWith('.test.tsx');
}

function hasSlashLineComment(content) {
  for (const line of content.split(/\r?\n/)) {
    /* Strip single/double/backtick string literals before scanning for // */
    const stripped = line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '');

    if (/(^|[^/:])\/\/(?!\/)/.test(stripped)) {
      return true;
    }
  }

  return false;
}

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.turbo') {
      continue;
    }

    const full = join(dir, entry);
    const stat = statSync(full);
    const rel = relative(ROOT, full);

    if (stat.isDirectory()) {
      if (/[A-Z]/.test(entry)) {
        errors.push(`Non-kebab-case directory: ${rel}`);
      }

      if (rel.startsWith('apps/web/src/') && rel.split('/').length === 4 && FORBIDDEN_WEB_ROOT_DIRS.has(entry)) {
        errors.push(`Forbidden frontend root dump folder: ${rel}`);
      }

      walk(full);
      continue;
    }

    if (!entry.endsWith('.ts') && !entry.endsWith('.tsx')) {
      continue;
    }

    if (/[A-Z]/.test(basename(entry))) {
      errors.push(`Non-kebab-case filename: ${rel}`);
    }

    const content = readFileSync(full, 'utf8');
    const lineCount = content.length === 0 ? 0 : content.replace(/\r?\n$/, '').split(/\r?\n/).length;

    if (!STATIC_CATALOG_ALLOWLIST.has(rel) && lineCount > MAX_LINES) {
      errors.push(`File exceeds ${MAX_LINES}-line limit (${lineCount} lines): ${rel}`);
    }

    if (/\bconsole\.log\s*\(/.test(content)) {
      errors.push(`Forbidden console.log in: ${rel}`);
    }

    if (/:\s*any\b|\bas\s+any\b/.test(content)) {
      errors.push(`Forbidden 'any' type in: ${rel}`);
    }

    if (hasSlashLineComment(content)) {
      errors.push(`Use /* <=8 words */ block comments instead of // in: ${rel}`);
    }

    if (rel.startsWith('apps/api/src/') && rel.endsWith('.routes.ts') && /\btry\s*\{/.test(content)) {
      errors.push(`Forbidden try/catch in route file (use app.onError): ${rel}`);
    }

    if (
      rel.startsWith('apps/api/src/') &&
      !isTestFile(rel) &&
      !rel.endsWith('nominal-codes.ts') &&
      /['"](11|12|23|31|41|51|71)\d{4}['"]/.test(content)
    ) {
      errors.push(`Raw 6-digit nominal code outside nominal-codes.ts: ${rel}`);
    }

    if (rel.startsWith('apps/api/src/') && !isTestFile(rel) && /x-org-id/i.test(content)) {
      errors.push(`Forbidden X-Org-Id header reference in API runtime: ${rel}`);
    }

    if (
      !isTestFile(rel) &&
      !rel.endsWith('coa-seed.ts') &&
      /(['"])((19|20)\d{2}-\d{2}-\d{2}|FY\d{4}-\d{2})\1/.test(content)
    ) {
      errors.push(`Hardcoded date or fiscal year string in non-test source: ${rel}`);
    }
  }
}

for (const root of SCAN_ROOTS) {
  walk(join(ROOT, root));
}

if (errors.length > 0) {
  process.stderr.write(`Structure standards check FAILED (${errors.length} violation(s)):\n`);

  for (const err of errors) {
    process.stderr.write(`  - ${err}\n`);
  }

  process.exit(1);
}

process.stdout.write(
  `Structure standards check PASSED (all files <=${MAX_LINES}L, kebab-case, zero any/console.log///, zero route try/catch, zero raw nominals).\n`
);
