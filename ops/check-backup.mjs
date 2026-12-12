import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

export async function checkBackup(environment, path, now = Date.now()) {
  assert(path, 'Set BACKUP_PATH to the encrypted backup restored for this release');
  const file = basename(path);
  const match = /^(staging|production)-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.dump\.gpg$/.exec(file);

  assert(match && match[1] === environment, 'Wrong backup name or environment');
  const [, , year, month, day, hour, minute, second] = match;
  const date = year + '-' + month + '-' + day + 'T' + hour + ':' + minute + ':' + second + '.000Z';
  const age = now - Date.parse(date);

  assert(age >= 0 && age <= 3600000 && new Date(date).toISOString() === date, 'Require a backup from the last hour');
  const checksum = (await readFile(path + '.sha256', 'utf8')).trim();
  const hash = createHash('sha256');
  let bytes = 0;

  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    hash.update(chunk);
  }

  assert(bytes > 0 && checksum === hash.digest('hex') + '  ' + file, 'Backup checksum mismatch');
}
