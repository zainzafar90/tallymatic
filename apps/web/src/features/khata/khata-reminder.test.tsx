import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { changeAppLocale, i18n } from '../../i18n';
import { buildReminderMessage, buildReminderUrl, canRemind, sendReminder, type ReminderInput } from './khata-reminder';
import { ReminderPanel } from './reminder-sheet';

const INPUT: ReminderInput = { name: 'Adil Traders', org: 'Zain Mobiles', netBalance: 5280, currencyPrefix: 'PKR', phone: '0300-1234567' };

describe('Khata reminder', () => {
  afterAll(async () => {
    await changeAppLocale('en');
  });

  it('writes a polite English message with the net balance and business name', async () => {
    await changeAppLocale('en');

    const message = buildReminderMessage(i18n.getFixedT(null, 'ledger'), INPUT);

    expect(message).toContain('Adil Traders');
    expect(message).toContain('Zain Mobiles');
    expect(message).toContain('5,280');
    expect(message.toLowerCase()).toContain('reminder');
  });

  it('writes the message in Roman Urdu for the roman locale', async () => {
    await changeAppLocale('roman');

    const message = buildReminderMessage(i18n.getFixedT(null, 'ledger'), INPUT);

    expect(message).toContain('Zain Mobiles');
    expect(message).toContain('5,280');
    expect(message).toContain('Meherbani');
  });

  it('previews without opening WhatsApp and opens only when Send is called', () => {
    const open = vi.fn();
    const message = 'Hello';
    const url = buildReminderUrl(INPUT, message);
    const html = renderToStaticMarkup(<ReminderPanel message={message} onSend={() => sendReminder(url, open)} onCancel={() => undefined} />);

    expect(html).toContain('Hello');
    expect(open).not.toHaveBeenCalled();

    sendReminder(url, open);

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('https://wa.me/923001234567?text=Hello', '_blank', 'noopener,noreferrer');
  });

  it('only offers a reminder when the customer owes money', () => {
    expect(canRemind(1)).toBe(true);
    expect(canRemind(0)).toBe(false);
    expect(canRemind(-500)).toBe(false);
  });
});
