import { useTranslation } from 'react-i18next';
import { Select } from '../components/ui/select';
import { useActiveBranch } from './use-active-branch';

export function BranchPicker() {
  const { t } = useTranslation('nav');
  const { branches, hasMultipleBranches, activeBranch, selectBranch } = useActiveBranch();

  if (!hasMultipleBranches) {
    return null;
  }

  const fallbackId = branches.find((b) => b.isDefault)?.id ?? branches[0]?.id ?? '';

  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{t('topBar.workingAt')}</span>
      <Select
        compact
        ariaLabel={t('topBar.workingAt')}
        value={activeBranch?.id ?? fallbackId}
        options={branches.map((b) => ({ value: b.id, label: b.name }))}
        className="w-40"
        onChange={selectBranch}
      />
    </div>
  );
}
