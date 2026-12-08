const DOC_STATUS_KEYS = {
  approved: 'common:status.approved',
  cancelled: 'common:status.cancelled',
  completed: 'common:status.completed',
  dispatched: 'common:status.dispatched',
  draft: 'common:status.draft',
  invoiced: 'common:status.invoiced',
  ordered: 'common:status.ordered',
  pending: 'common:status.pending',
  posted: 'common:status.posted',
  voided: 'common:status.voided',
} as const;

export function docStatusKey(status: string): (typeof DOC_STATUS_KEYS)[keyof typeof DOC_STATUS_KEYS] | null {
  return status in DOC_STATUS_KEYS ? DOC_STATUS_KEYS[status as keyof typeof DOC_STATUS_KEYS] : null;
}
