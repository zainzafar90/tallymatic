import { useState } from 'react';
import type { DocumentDraftSummary } from '@tezaccount/shared';

export function useDocumentDraft() {
  const [active, setActive] = useState<DocumentDraftSummary | null>(null);
  const [open, setOpen] = useState(false);
  const source = active && !active.template ? { id: active.id, revision: active.revision } : undefined;

  function reset() {
    setActive(null);
    setOpen(false);
  }

  return { active, setActive, source, open, setOpen, reset };
}
