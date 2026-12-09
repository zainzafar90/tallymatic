export interface BranchOption {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  isDefault: boolean;
}

type Listener = () => void;

const listeners = new Set<Listener>();
let boundOrgId = '';
let activeBranchId: string | null = null;

export function branchStorageKey(orgId: string): string {
  return `tallymatic_branch:${orgId}`;
}

export function readStoredBranchId(orgId: string, storage?: Pick<Storage, 'getItem'>): string | null {
  try {
    return (storage ?? window.localStorage).getItem(branchStorageKey(orgId)) || null;
  } catch {
    return null;
  }
}

export function writeStoredBranchId(
  orgId: string,
  branchId: string | null,
  storage?: Pick<Storage, 'setItem' | 'removeItem'>
): void {
  try {
    const target = storage ?? window.localStorage;

    if (branchId) {
      target.setItem(branchStorageKey(orgId), branchId);
    } else {
      target.removeItem(branchStorageKey(orgId));
    }
  } catch {
    /* Storage blocked: choice lasts this session only */
  }
}

export function resolveActiveBranch(stored: string | null, branches: BranchOption[]): BranchOption | null {
  if (branches.length < 2) {
    return null;
  }

  return branches.find((b) => b.id === stored) ?? branches.find((b) => b.isDefault) ?? branches[0] ?? null;
}

export function resolvePostingBranchId(
  active: BranchOption | null,
  stored: string | null,
  branchesLoaded: boolean
): string | null {
  if (active) {
    return active.id;
  }

  return branchesLoaded ? null : stored;
}

export function getActiveBranchId(): string | null {
  return activeBranchId;
}

export function subscribeActiveBranch(listener: Listener): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export function bindActiveBranchOrg(orgId: string): void {
  if (orgId === boundOrgId) {
    return;
  }

  boundOrgId = orgId;
  activeBranchId = orgId ? readStoredBranchId(orgId) : null;
}

export function setActiveBranchId(next: string | null, persist = true): void {
  if (next === activeBranchId) {
    return;
  }

  activeBranchId = next;

  if (persist && boundOrgId) {
    writeStoredBranchId(boundOrgId, next);
  }

  listeners.forEach((listener) => listener());
}
