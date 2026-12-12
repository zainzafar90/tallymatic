import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DOCUMENT_DRAFT_RESOURCES, supportsTemplate, type SavedDocumentDraft, type DocumentDraftPayload, type DocumentDraftSummary } from '@tezaccount/shared';
import { FolderOpen } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import type { useDocumentDraft } from './use-document-draft';

interface DraftPanelProps {
  state: ReturnType<typeof useDocumentDraft>;
  payload: DocumentDraftPayload;
  disabled?: boolean;
  onRestore: (row: SavedDocumentDraft) => void | Promise<void>;
}

type Action =
  | { type: 'save'; template: boolean }
  | { type: 'open' | 'delete'; row: DocumentDraftSummary };

export function DocumentDraftPanel({ state, payload, disabled, onRestore }: DraftPanelProps) {
  const { t } = useTranslation(['sales', 'common']);
  const session = useSessionQuery().data;
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [offset, setOffset] = useState(0);
  const [confirm, setConfirm] = useState<Action | null>(null);
  const { active, open, setOpen, setActive } = state;
  const invoice = payload.kind === 'invoice';
  const templates = supportsTemplate(payload.kind);
  const plain = payload.kind === 'receipt' ? t('drafts.receipts') : t('drafts.documents');
  const title = templates ? t('drafts.invoices') : plain;
  const url = '/api/drafts/' + payload.kind;
  const costRequired = ['bill', 'goods_receipt', 'payment'].includes(payload.kind);
  const allowed = !(costRequired && session?.canViewCost === false) && hasSessionPermission(session, DOCUMENT_DRAFT_RESOURCES[payload.kind], 'add');
  const list = useQuery({
    queryKey: [...queryKeys.documentDrafts, session?.organization?.id, session?.user.id, payload.kind, offset],
    queryFn: ({ signal }) => requestJson<{ drafts: DocumentDraftSummary[]; hasMore: boolean }>(url + '?offset=' + offset, { signal }),
    enabled: open && allowed,
    staleTime: 0,
  });
  const mutation = useMutation({
    mutationFn: run,
    onError: error => toast.error(apiErrorMessage(error)),
    onSettled: () => {
      setConfirm(null);
      void client.invalidateQueries({ queryKey: queryKeys.documentDrafts });
    },
  });

  async function run(action: Action) {
    if (action.type === 'save') {
      const template = action.template;
      const source = active?.template === template ? { id: active.id, revision: active.revision } : undefined;
      const saved = await requestJson<DocumentDraftSummary>(url, {
        method: 'POST', body: JSON.stringify({ name, template, payload, source }),
      });

      if (!template || !state.source) {
        setActive(saved);
      }

      toast.success(t(template ? 'drafts.templateSaved' : 'drafts.saved'));
      setOpen(false);

      return;
    }

    const { id, revision } = action.row;

    if (action.type === 'delete') {
      await requestJson(url + '/' + id + '?revision=' + revision, { method: 'DELETE' });

      if (active?.id === id) {
        setActive(null);
        setName('');
      }

      setOffset(0);
      toast.success(t('drafts.deleted'));

      return;
    }

    const saved = await requestJson<SavedDocumentDraft>(url + '/' + id);

    await onRestore(saved);
    setActive(saved);
    setOpen(false);
    toast.success(t('drafts.opened'));
  }

  function show() {
    setName(active?.name ?? '');
    setOffset(0);
    setConfirm(null);
    setOpen(true);
  }

  if (!allowed) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <Button size="xs" onClick={show} disabled={disabled}>
        <FolderOpen className="size-4" />{title}
      </Button>
      {active && (
        <span className="break-all text-zinc-600 dark:text-zinc-300">
          {t(active.template ? 'drafts.template' : 'drafts.editing')} · {active.name}
        </span>
      )}
      <SheetDialog isOpen={open} title={title} subtitle={t('drafts.private')} onClose={() => !mutation.isPending && setOpen(false)}>
        <fieldset className="min-w-0 space-y-4" disabled={mutation.isPending} onKeyDown={event => {
          if (event.key === 'Enter') {
            event.stopPropagation();
          }
        }}>
          <Input label={t('drafts.name')} maxLength={120} value={name} onChange={event => setName(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" disabled={!name.trim()} onClick={() => mutation.mutate({ type: 'save', template: false })}>
              {t(state.source ? 'drafts.update' : 'drafts.save')}
            </Button>
            {templates && (
              <Button size="sm" disabled={!name.trim()} onClick={() => mutation.mutate({ type: 'save', template: true })}>
                {t(active?.template ? 'drafts.updateTemplate' : 'drafts.saveTemplate')}
              </Button>
            )}
          </div>
          {templates && !invoice && <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('drafts.freshDate')}</p>}
          {invoice && <p className="text-xs text-zinc-500 dark:text-zinc-400">{t('drafts.templateRules')}</p>}
          {list.isError && <p role="alert">{apiErrorMessage(list.error)}</p>}
          {list.data?.drafts.length === 0 && <p className="text-sm">{t('drafts.empty')}</p>}
          <ul className="divide-y divide-zinc-950/10 dark:divide-white/10">
            {list.data?.drafts.map(row => (
              <li key={row.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                <div className="min-w-32 flex-1">
                  <strong className="break-all">{row.name}</strong>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t(row.template ? 'drafts.template' : 'common:status.draft')} · <DateText value={row.updatedAt.slice(0, 10)} />
                  </p>
                </div>
                <Button size="xs" onClick={() => setConfirm({ type: 'open', row })}>{t(row.template ? 'drafts.use' : 'drafts.resume')}</Button>
                <Button size="xs" variant="dangerOutline" onClick={() => setConfirm({ type: 'delete', row })}>{t('drafts.delete')}</Button>
                {confirm && confirm.type !== 'save' && confirm.row.id === row.id && (
                  <div className="flex w-full flex-wrap items-center gap-2 text-xs">
                    <span>{t(confirm.type === 'delete' ? 'drafts.confirmDelete' : 'drafts.replace')}</span>
                    <Button size="xs" variant={confirm.type === 'delete' ? 'danger' : 'primary'} onClick={() => mutation.mutate(confirm)}>
                      {t('drafts.confirm')}
                    </Button>
                    <Button size="xs" onClick={() => setConfirm(null)}>{t('common:actions.cancel')}</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {(offset > 0 || list.data?.hasMore) && (
            <div className="flex justify-between">
              <Button size="xs" disabled={!offset} onClick={() => setOffset(offset - 10)}>{t('drafts.previous')}</Button>
              <Button size="xs" disabled={!list.data?.hasMore} onClick={() => setOffset(offset + 10)}>{t('drafts.next')}</Button>
            </div>
          )}
        </fieldset>
      </SheetDialog>
    </div>
  );
}
