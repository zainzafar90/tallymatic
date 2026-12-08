import { useTranslation } from 'react-i18next';
import { Badge, type BadgeColor } from './badge';
import { STATUS_MAP, type StatusKey } from './status-badge-map';

type StatusTranslate = (key: StatusKey) => string;

export function resolveStatusBadge(status: string, t: StatusTranslate): { label: string; color: BadgeColor } {
  const key = status.trim().toLowerCase();
  const mapped = STATUS_MAP[key];

  if (mapped) {
    return { label: t(mapped.key), color: mapped.color };
  }

  const label = key
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

  return { label: label || t('status.unknown'), color: 'zinc' };
}

export interface StatusBadgeProps {
  status: string;
  className?: string;
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const { t } = useTranslation('common');
  const resolved = resolveStatusBadge(status, t);

  return (
    <Badge color={resolved.color} className={className}>
      {resolved.label}
    </Badge>
  );
}
