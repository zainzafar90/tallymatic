import { z } from 'zod';
import { LOCK_DATE_MODES } from './enums.js';
import { isoDateSchema } from './schemas.js';

const days = z.number().int().min(0).max(3650);

export const memberLockFields = z.object({
  lockMode: z.enum(LOCK_DATE_MODES),
  fixedLockDate: isoDateSchema.nullable(),
  rollingUnlockDays: days,
});

export const memberLockSnapshot = memberLockFields.extend({ policyId: z.string().uuid() }).strict();

export const setMemberLocksSchema = z.object({
  members: z.array(memberLockSnapshot).min(1).max(250)
    .refine(rows => new Set(rows.map(row => row.policyId.toLowerCase())).size === rows.length),
  rule: z.discriminatedUnion('lockMode', [
    z.object({ lockMode: z.literal('none') }).strict(),
    z.object({ lockMode: z.literal('fixed_date'), fixedLockDate: isoDateSchema }).strict(),
    z.object({ lockMode: z.literal('rolling_days'), rollingUnlockDays: days }).strict(),
  ]),
}).strict();

export type MemberLock = z.infer<typeof memberLockFields>;
export type SetMemberLocks = z.infer<typeof setMemberLocksSchema>;

export function memberLockValues(rule: SetMemberLocks['rule']): MemberLock {
  return {
    lockMode: rule.lockMode,
    fixedLockDate: rule.lockMode === 'fixed_date' ? rule.fixedLockDate : null,
    rollingUnlockDays: rule.lockMode === 'rolling_days' ? rule.rollingUnlockDays : 0,
  };
}

export interface MemberLockRecord {
  id: string;
  policyId: string | null;
  actorId: string | null;
  createdAt: string;
  before: MemberLock | null;
  after: MemberLock | null;
  snapshot: boolean;
}
