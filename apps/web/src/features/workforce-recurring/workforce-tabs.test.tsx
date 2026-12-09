import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkforceTabs } from './workforce-tabs';

const labels = { employees: 'Employees', targets: 'Targets', recurring: 'Recurring' };

describe('workforce tabs', () => {
  it('shows Employees, Targets and Recurring with the active one selected', () => {
    const html = renderToStaticMarkup(<WorkforceTabs active="targets" labels={labels} onChange={() => undefined} />);

    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html).toMatch(/aria-selected="true"[^>]*>Targets</);
    expect(html).toMatch(/aria-selected="false"[^>]*>Recurring</);
  });
});
