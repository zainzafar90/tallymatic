import { Badge, type BadgeColor } from './badge';

const STATUS_MAP: Record<string, { label: string; color: BadgeColor }> = {
  approved: { label: 'Open', color: 'amber' },
  partially_paid: { label: 'Partial', color: 'amber' },
  paid: { label: 'Paid', color: 'emerald' },
  settled: { label: 'Settled', color: 'emerald' },
  voided: { label: 'Voided', color: 'rose' },
  void: { label: 'Voided', color: 'rose' },
  draft: { label: 'Draft', color: 'zinc' },
  active: { label: 'Active', color: 'emerald' },
  inactive: { label: 'Archived', color: 'zinc' },
  pending: { label: 'Pending', color: 'amber' },
  ordered: { label: 'Ordered', color: 'emerald' },
  dispatched: { label: 'Dispatched', color: 'sky' },
  invoiced: { label: 'Invoiced', color: 'emerald' },
  completed: { label: 'Completed', color: 'emerald' },
  cancelled: { label: 'Cancelled', color: 'rose' },
  received: { label: 'Received', color: 'zinc' },
  presented: { label: 'Presented', color: 'amber' },
  cleared: { label: 'Cleared', color: 'emerald' },
  returned: { label: 'Bounced', color: 'rose' },
  stopped: { label: 'Stopped', color: 'rose' },
  expired: { label: 'Expired', color: 'rose' },
  critical_7d: { label: 'Critical ≤7d', color: 'rose' },
  warning_30d: { label: 'Expiring ≤30d', color: 'amber' },
  healthy: { label: 'Healthy', color: 'emerald' },
  quarantine_claim: { label: 'Quarantine', color: 'rose' },
  general: { label: 'General', color: 'emerald' },
  pos_counter: { label: 'POS Counter', color: 'sky' },
};

export function resolveStatusBadge(status: string): { label: string; color: BadgeColor } {
  const key = status.trim().toLowerCase();
  const mapped = STATUS_MAP[key];

  if (mapped) {
    return mapped;
  }

  const label = key
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

  return { label: label || 'Unknown', color: 'zinc' };
}

export interface StatusBadgeProps {
  status: string;
  className?: string;
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const resolved = resolveStatusBadge(status);

  return (
    <Badge color={resolved.color} className={className}>
      {resolved.label}
    </Badge>
  );
}
