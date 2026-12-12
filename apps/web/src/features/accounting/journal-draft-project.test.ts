import { describe, expect, it } from 'vitest';
import { documentDraftPayloadSchema, documentTemplate } from '@tezaccount/shared';

describe('Journal Entry draft Projects', () => {
  const draft = {
    kind: 'journal', entryDate: '2026-12-12', memo: 'Maintenance',
    lines: [
      { accountCode: 'expense', debit: '100', credit: '' },
      { accountCode: 'bank', debit: '', credit: '100' },
    ],
  };

  it('preserves tags on individual lines through draft and template storage', () => {
    const tagged = { ...draft, lines: [{ ...draft.lines[0], projectId: crypto.randomUUID() }, draft.lines[1]] };
    const parsed = documentDraftPayloadSchema.parse(tagged);

    expect(parsed).toEqual(tagged);
    expect(documentTemplate(parsed)).toEqual({ ...tagged, entryDate: '' });
  });

  it('accepts older untagged drafts and rejects malformed project references', () => {
    expect(documentDraftPayloadSchema.parse(draft)).toEqual(draft);
    expect(documentDraftPayloadSchema.safeParse({
      ...draft, lines: draft.lines.map(line => ({ ...line, projectId: 'bad' })),
    }).success).toBe(false);
  });
});
