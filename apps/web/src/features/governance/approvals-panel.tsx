import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import { useSessionQuery } from '../auth/auth.queries';
import type { GovernanceApprovalDto } from './governance.api';
import { useGovernanceMutations } from './governance.queries';

export interface ApprovalsPanelProps {
  approvals: GovernanceApprovalDto[];
}

function formatEntity(raw: string): string {
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function ApprovalsPanel({ approvals }: ApprovalsPanelProps) {
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const { decideApproval } = useGovernanceMutations();
  const session = useSessionQuery();
  const canDecide = session.data?.actorRole === 'owner' || session.data?.actorRole === 'manager';

  async function decide(approvalId: string, decision: 'approved' | 'rejected') {
    try {
      await decideApproval.mutateAsync({ approvalId, decision, notes: decisionNotes[approvalId] });
      toast.success(decision === 'approved' ? 'Request approved' : 'Request rejected');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <TableContainer>
      <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
        <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
          <tr>
            <th className="px-4 py-2.5 text-start">Item</th>
            <th className="px-4 py-2.5 text-start">Requested By</th>
            <th className="px-4 py-2.5 text-start">Notes</th>
            <th className="px-4 py-2.5 text-start">Status</th>
            <th className="px-4 py-2.5 text-end">Decision</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
          {approvals.length === 0 ? (
            <tr>
              <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                No pending approvals right now.
              </td>
            </tr>
          ) : (
            approvals.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-2.5 font-semibold text-zinc-900 dark:text-white">{formatEntity(a.entityType)}</td>
                <td className="px-4 py-2.5">{a.requestedByName}</td>
                <td className="px-4 py-2.5 text-zinc-500">{a.notes ?? '—'}</td>
                <td className="px-4 py-2.5">
                  <Badge color={a.status === 'approved' ? 'emerald' : 'amber'}>{formatEntity(a.status)}</Badge>
                </td>
                <td className="px-4 py-2.5 text-end">
                  {a.status === 'pending' && canDecide && (
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      <input
                        value={decisionNotes[a.id] ?? ''}
                        onChange={(e) => setDecisionNotes((prev) => ({ ...prev, [a.id]: e.target.value }))}
                        placeholder="Optional note..."
                        className="w-36 rounded-md border border-zinc-950/10 bg-white px-2 py-1 text-xs dark:border-white/10 dark:bg-zinc-900"
                      />
                      <Button size="xs" onClick={() => void decide(a.id, 'approved')}>
                        <Check className="size-3.5" /> Approve
                      </Button>
                      <Button size="xs" variant="outline" onClick={() => void decide(a.id, 'rejected')}>
                        <X className="size-3.5" /> Reject
                      </Button>
                    </div>
                  )}
                  {a.status === 'pending' && !canDecide && <Badge color="zinc">Awaiting Manager</Badge>}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </TableContainer>
  );
}
