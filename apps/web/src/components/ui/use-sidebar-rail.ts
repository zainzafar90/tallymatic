import { useState } from 'react';

const STORAGE_KEY = 'tezaccount-sidebar-rail';

function readStoredRail(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

export function useSidebarRail() {
  const [isRail, setIsRail] = useState(readStoredRail);

  function toggleRail() {
    const next = !isRail;

    setIsRail(next);

    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, next ? 'collapsed' : 'expanded');
    } catch {
      /* Private mode blocks storage; keep in-memory state */
    }
  }

  return { isRail, toggleRail };
}
