import type { DocumentDraftPayload } from '@tezaccount/shared';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../components/ui/cn';
import { Input } from '../../components/ui/input';
import { Select, type SelectOption } from '../../components/ui/select';

export type DraftLine = Extract<DocumentDraftPayload, { kind: 'journal' }>['lines'][number];

interface Props {
  line: DraftLine;
  first: boolean;
  canRemove: boolean;
  accountOptions: SelectOption[];
  projectOptions: SelectOption[];
  onChange: (patch: Partial<DraftLine>) => void;
  onRemove: () => void;
}

export function JournalLineFields({ line, first, canRemove, accountOptions, projectOptions, onChange, onRemove }: Props) {
  const { t } = useTranslation(['accounting', 'common']);
  const showProject = projectOptions.length > 0 || Boolean(line.projectId);
  const unavailable = line.projectId && !projectOptions.some(p => p.value === line.projectId);

  return (
    <div className={cn('grid grid-cols-12 items-end gap-2 lg:[&>div]:col-span-1', showProject
      ? 'lg:grid-cols-[4fr_2fr_2fr_3.5fr_2rem]'
      : 'lg:grid-cols-[6fr_2fr_3fr_2rem]')}>
      <div className="col-span-12 min-w-0">
        <Select
          searchable label={first ? t('common:fields.account') : undefined} ariaLabel={t('common:fields.account')}
          placeholder={t('manual.accountSearch')} value={line.accountCode} options={accountOptions}
          onChange={accountCode => onChange({ accountCode })}
        />
      </div>
      <div className={showProject ? 'col-span-6 min-w-0' : 'col-span-5 min-w-0'}>
        <Input
          label={first ? t('common:fields.debit') : undefined} aria-label={t('common:fields.debit')}
          placeholder="0.00" value={line.debit} isMono
          onChange={e => onChange({ debit: e.target.value, credit: e.target.value ? '' : line.credit })}
        />
      </div>
      <div className={showProject ? 'col-span-6 min-w-0' : 'col-span-5 min-w-0'}>
        <Input
          label={first ? t('common:fields.credit') : undefined} aria-label={t('common:fields.credit')}
          placeholder="0.00" value={line.credit} isMono
          onChange={e => onChange({ credit: e.target.value, debit: e.target.value ? '' : line.debit })}
        />
      </div>
      {showProject && (
        <div className="col-span-10 min-w-0">
          <Select
            searchable clearable label={first ? t('manual.project') : undefined} ariaLabel={t('manual.project')}
            placeholder={unavailable ? t('manual.projectUnavailable') : t('manual.noProject')}
            value={line.projectId ?? ''} options={projectOptions} onChange={value => onChange({ projectId: value || undefined })}
          />
        </div>
      )}
      <div className="col-span-2 pb-1">
        <button
          type="button" onClick={onRemove} disabled={!canRemove} aria-label={t('manual.removeLine')}
          className="cursor-pointer rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-white/10"
        >
          <Trash2 className="size-4" />
        </button>
      </div>
    </div>
  );
}
