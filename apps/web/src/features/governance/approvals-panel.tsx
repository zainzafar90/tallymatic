import { documentReviewTypes, isDocumentReview, type ReviewTarget } from '@tezaccount/shared';
import { useState } from 'react';
import { Check, X } from 'lucide-react';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import { useSessionQuery } from '../auth/auth.queries';
import type { GovernanceApprovalDto } from './governance.api';
import { DocumentReviewButton } from './document-review';
import { useGovernanceMutations } from './governance.queries';
import { apiErrorMessage } from '../../app/api-error-message';

type ApprovalStatusKey = 'pending' | 'approved' | 'rejected';

export interface ApprovalsPanelProps {
  approvals: GovernanceApprovalDto[];
}

function formatEntity(raw: string): string {
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function reviewType(name: string): ReviewTarget['type'] {
  if (name === documentReviewTypes.PO) {
    return 'PO';
  }

  return name === documentReviewTypes.SQ ? 'SQ' : 'SO';
}

export function ApprovalsPanel({ approvals }: ApprovalsPanelProps) {
  const { t } = useTranslation(['governance', 'common']);
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const { decideApproval } = useGovernanceMutations();
  const session = useSessionQuery();
  const canDecide = session.data?.actorRole === 'owner' || session.data?.actorRole === 'manager';

  function entityLabel(raw: string): string {
    return t(`approvals.entities.${raw}` as ParseKeys<'governance'>, { defaultValue: formatEntity(raw) });
  }

  function statusLabel(status: string): string {
    return t(`approvals.status.${status as ApprovalStatusKey}`, { defaultValue: formatEntity(status) });
  }

  async function decide(approvalId: string, decision: 'approved' | 'rejected') {
    try {
      await decideApproval.mutateAsync({ approvalId, decision, notes: decisionNotes[approvalId] });
      toast.success(decision === 'approved' ? t('approvals.toast.approved') : t('approvals.toast.rejected'));
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
        <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-2.5 text-start">{t('approvals.item')}</th>
            <th className="px-4 py-2.5 text-start">{t('approvals.requestedBy')}</th>
            <th className="px-4 py-2.5 text-start">{t('common:fields.notes')}</th>
            <th className="px-4 py-2.5 text-start">{t('common:fields.status')}</th>
            <th className="px-4 py-2.5 text-end">{t('approvals.decision')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {approvals.length === 0 ? (
            <tr>
              <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                {t('approvals.empty')}
              </td>
            </tr>
          ) : (
            approvals.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-2.5 font-semibold text-zinc-900 dark:text-white">{entityLabel(a.entityType)}</td>
                <td className="px-4 py-2.5">{a.requestedByName}</td>
                <td className="px-4 py-2.5 text-zinc-500">{a.notes ?? '—'}</td>
                <td className="px-4 py-2.5">
                  <Badge color={a.status === 'approved' ? 'emerald' : 'amber'}>{statusLabel(a.status)}</Badge>
                </td>
                <td className="px-4 py-2.5 text-end">
                  {a.status === 'pending' && isDocumentReview(a.entityType) && (
                    <DocumentReviewButton type={reviewType(a.entityType)} id={a.entityId} status="pending_approval" />
                  )}
                  {a.status === 'pending' && !isDocumentReview(a.entityType) && canDecide && (
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      <input
                        value={decisionNotes[a.id] ?? ''}
                        onChange={(e) => setDecisionNotes((prev) => ({ ...prev, [a.id]: e.target.value }))}
                        placeholder={t('approvals.notePlaceholder')}
                        className="w-36 rounded-md border border-zinc-950/10 bg-white px-2 py-1 text-xs dark:border-white/10 dark:bg-zinc-900"
                      />
                      <Button size="xs" onClick={() => void decide(a.id, 'approved')}>
                        <Check className="size-3.5" /> {t('approvals.approve')}
                      </Button>
                      <Button size="xs" variant="outline" onClick={() => void decide(a.id, 'rejected')}>
                        <X className="size-3.5" /> {t('approvals.reject')}
                      </Button>
                    </div>
                  )}
                  {a.status === 'pending' && !isDocumentReview(a.entityType) && !canDecide && <Badge color="zinc">{t('approvals.awaitingManager')}</Badge>}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </TableContainer>
  );
}
