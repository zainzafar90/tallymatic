import { useTranslation } from 'react-i18next';
import { Select } from '../components/ui/select';
import { useActiveBranch } from './use-active-branch';

export interface BranchFilterSelectProps {
  value: string;
  onChange: (next: string) => void;
  labeled?: boolean;
  className?: string;
}

export function BranchFilterSelect({ value, onChange, labeled = false, className }: BranchFilterSelectProps) {
  const { t } = useTranslation('common');
  const { branches, hasMultipleBranches } = useActiveBranch();

  if (!hasMultipleBranches) {
    return null;
  }

  const knownValue = branches.some((b) => b.id === value) ? value : '';

  return (
    <Select
      compact={!labeled}
      label={labeled ? t('branchFilter.label') : undefined}
      ariaLabel={t('branchFilter.label')}
      value={knownValue}
      options={[{ value: '', label: t('branchFilter.all') }, ...branches.map((b) => ({ value: b.id, label: b.name }))]}
      className={className}
      onChange={onChange}
    />
  );
}
