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

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.turbo') continue;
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

    if (!entry.endsWith('.ts') && !entry.endsWith('.tsx')) continue;

    if (/[A-Z]/.test(basename(entry))) {
      errors.push(`Non-kebab-case filename: ${rel}`);
    }

    const content = readFileSync(full, 'utf8');
    const lineCount = content.split('\n').length;
    if (!STATIC_CATALOG_ALLOWLIST.has(rel) && lineCount > MAX_LINES) {
      errors.push(`File exceeds ${MAX_LINES}-line limit (${lineCount} lines): ${rel}`);
    }

    if (/\bconsole\.log\s*\(/.test(content)) {
      errors.push(`Forbidden console.log in: ${rel}`);
    }
    if (/:\s*any\b|\bas\s+any\b/.test(content)) {
      errors.push(`Forbidden 'any' type in: ${rel}`);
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

process.stdout.write(`Structure standards check PASSED (all files <=${MAX_LINES}L, kebab-case, zero any, zero console.log).\n`);
