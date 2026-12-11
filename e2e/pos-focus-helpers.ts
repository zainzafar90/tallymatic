import { expect, type Page } from '@playwright/test';

export interface FocusStop {
  name: string;
  onScreen: boolean;
  hasFocusRing: boolean | null;
}

declare global {
  interface Window {
    posPaintBeforeFocus?: Map<Element, string>;
  }
}

/* Snapshot styles before Tab; blur would disturb comboboxes */
async function snapshotPaint(page: Page): Promise<void> {
  await page.evaluate(() => {
    const paint = (el: Element) => {
      const s = getComputedStyle(el);

      return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor].join('|');
    };
    const map = new Map<Element, string>();

    for (const el of document.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')) {
      if (el !== document.activeElement) {
        map.set(el, paint(el));
      }
    }

    window.posPaintBeforeFocus = map;
  });
}

export async function readFocusStop(page: Page): Promise<FocusStop> {
  return page.evaluate(() => {
    const el = document.activeElement;

    if (!(el instanceof HTMLElement)) {
      return { name: '', onScreen: false, hasFocusRing: false };
    }

    const label = el.getAttribute('aria-label') ?? (el instanceof HTMLInputElement ? el.labels?.[0]?.textContent : null);
    const name = (label ?? el.getAttribute('placeholder') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const onScreen = rect.width > 0 && hit !== null && (hit === el || el.contains(hit));
    const s = getComputedStyle(el);
    const now = [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor].join('|');
    const before = window.posPaintBeforeFocus?.get(el);

    return { name, onScreen, hasFocusRing: before === undefined ? null : before !== now };
  });
}

export async function expectFocusStop(page: Page, name: RegExp): Promise<void> {
  await expect.poll(async () => (await readFocusStop(page)).name, { message: 'focused control' }).toMatch(name);
  const stop = await readFocusStop(page);

  expect(stop.onScreen, `${stop.name} is visible on screen`).toBe(true);
  expect(stop.hasFocusRing, `${stop.name} shows a focus ring`).not.toBe(false);
}

async function pressAndRead(page: Page, key: 'Tab' | 'Shift+Tab'): Promise<FocusStop> {
  await snapshotPaint(page);
  await page.keyboard.press(key);

  return readFocusStop(page);
}

export async function tabThrough(page: Page, key: 'Tab' | 'Shift+Tab', stops: RegExp[]): Promise<void> {
  for (const name of stops) {
    const stop = await pressAndRead(page, key);

    expect(stop.name, 'focused control').toMatch(name);
    expect(stop.onScreen, `${stop.name} is visible on screen`).toBe(true);
    expect(stop.hasFocusRing, `${stop.name} shows a focus ring`).toBe(true);
  }
}

export async function tabUntil(page: Page, name: RegExp, maxStops = 20): Promise<void> {
  for (let i = 0; i < maxStops; i++) {
    const stop = await pressAndRead(page, 'Tab');

    expect(stop.onScreen, `${stop.name} is visible on screen`).toBe(true);
    expect(stop.hasFocusRing, `${stop.name} shows a focus ring`).toBe(true);

    if (name.test(stop.name)) {
      return;
    }
  }

  throw new Error(`Tab never reached ${name}`);
}
