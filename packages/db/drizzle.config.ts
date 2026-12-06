import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'drizzle-kit';

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  schema: resolve(here, 'src/schema/index.ts'),
  out: resolve(here, 'drizzle'),
  dialect: 'postgresql',
  dbCredentials: {
    url:
      process.env.DATABASE_ADMIN_URL ??
      process.env.DATABASE_URL ??
      'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic',
  },
});
