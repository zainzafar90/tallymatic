import { z } from 'zod';

export const maxWorkflowDurationMs = 3_600_000;
export const maxQueueAgeMs = 365 * 86_400_000;
export const maxQueueDepth = 10_000;
export const clientRevisionPattern = /^[0-9a-f]{40}$/;

const context = {
  layout: z.enum(['mobile', 'desktop']),
  clientRevision: z.string().regex(clientRevisionPattern).optional(),
};
const checkout = { ...context, workflow: z.literal('pos_checkout'), retry: z.boolean() };
const sync = { ...context, workflow: z.literal('pos_sync'), retry: z.boolean() };
const invoice = { ...context, workflow: z.literal('sales_invoice') };
const started = z.literal('started');
const durationMs = z.int().min(0).max(maxWorkflowDurationMs);

export const clientEventSchema = z.union([
  z.strictObject({ ...checkout, outcome: started }),
  z.strictObject({ ...checkout, outcome: z.enum(['success', 'failure', 'blocked', 'queued']), durationMs }),
  z.strictObject({ ...sync, outcome: started }),
  z.strictObject({ ...sync, outcome: z.enum(['success', 'failure']), durationMs }),
  z.strictObject({ ...invoice, outcome: started }),
  z.strictObject({ ...invoice, outcome: z.enum(['success', 'failure', 'blocked']), durationMs }),
  z.strictObject({
    ...context,
    workflow: z.literal('pos_queue'),
    outcome: z.literal('pending'),
    depth: z.int().min(1).max(maxQueueDepth),
    oldestAgeMs: z.int().min(0).max(maxQueueAgeMs).optional(),
  }),
]);

export type ClientEvent = z.infer<typeof clientEventSchema>;
