import type { Page } from '@playwright/test';

export function acceptedWorkflowEvents(page: Page) {
  const accepted: unknown[] = [];

  page.on('response', response => {
    if (response.url().endsWith('/api/public/client-events') && response.status() === 202) {
      const { clientRevision, ...event } = response.request().postDataJSON();

      if (clientRevision === undefined || /^[0-9a-f]{40}$/.test(clientRevision)) {
        accepted.push(event);
      }
    }
  });

  return accepted;
}
