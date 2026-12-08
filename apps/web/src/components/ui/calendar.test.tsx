import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';
import { APP_LOCALES, changeAppLocale, i18n, LOCALE_META } from '../../i18n';
import { Calendar } from './calendar';

describe('Calendar language attributes', () => {
  afterAll(async () => {
    await changeAppLocale('en');
  });

  it.each(APP_LOCALES)('%s declares its own lang and dir on DayPicker', async (locale) => {
    await changeAppLocale(locale);

    const html = renderToStaticMarkup(<Calendar onSelect={() => undefined} />);
    const meta = LOCALE_META[locale];

    expect(i18n.language).toBe(meta.i18nCode);
    expect(html).toContain(`lang="${meta.htmlLang}"`);
    expect(html).toContain(`dir="${meta.isRtl ? 'rtl' : 'ltr'}"`);
    expect(html).not.toContain('lang="en-US"');
  });
});
