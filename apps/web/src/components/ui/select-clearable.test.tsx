import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { changeAppLocale } from '../../i18n';
import { Combobox } from './combobox';
import { Select } from './select';

const noop = () => undefined;
const requiredOptions = [
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
];
const optionalOptions = [
  { value: '', label: 'All divisions' },
  { value: 'u1', label: 'Panels' },
];

describe('clearable Select and Combobox controls', () => {
  beforeAll(async () => {
    await changeAppLocale('en');
  });

  it('shows Clear selection on Combobox when a value is selected and hides when empty or non-clearable', () => {
    const withVal = renderToStaticMarkup(<Combobox value="u1" options={optionalOptions} onChange={noop} />);
    const empty = renderToStaticMarkup(<Combobox value="" options={optionalOptions} onChange={noop} />);
    const locked = renderToStaticMarkup(<Combobox value="u1" clearable={false} options={optionalOptions} onChange={noop} />);

    expect(withVal).toContain('aria-label="Clear selection"');
    expect(empty).not.toContain('aria-label="Clear selection"');
    expect(locked).not.toContain('aria-label="Clear selection"');
  });

  it('auto-enables clearing on Select when options include an empty option, and keeps required selects locked', () => {
    const optionalWithVal = renderToStaticMarkup(<Select value="u1" options={optionalOptions} onChange={noop} />);
    const optionalEmpty = renderToStaticMarkup(<Select value="" options={optionalOptions} onChange={noop} />);
    const requiredWithVal = renderToStaticMarkup(<Select value="cash" options={requiredOptions} onChange={noop} />);

    expect(optionalWithVal).toContain('aria-label="Clear selection"');
    expect(optionalEmpty).not.toContain('aria-label="Clear selection"');
    expect(requiredWithVal).not.toContain('aria-label="Clear selection"');
  });

  it('supports explicit clearable on searchable Select even without an empty option', () => {
    const html = renderToStaticMarkup(<Select searchable clearable value="cash" options={requiredOptions} onChange={noop} />);

    expect(html).toContain('aria-label="Clear selection"');
  });
});
