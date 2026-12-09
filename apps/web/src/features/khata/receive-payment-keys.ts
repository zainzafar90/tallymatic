export type ReceiveKeyAction = 'post' | 'advance' | 'ignore';

export interface ReceiveKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  defaultPrevented: boolean;
  targetTag: string;
}

export function classifyReceiveKey(event: ReceiveKeyEvent): ReceiveKeyAction {
  if (event.key !== 'Enter' || event.defaultPrevented) {
    return 'ignore';
  }

  if (event.ctrlKey || event.metaKey) {
    return 'post';
  }

  return event.targetTag === 'INPUT' ? 'advance' : 'ignore';
}

const FOCUSABLE = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

export function focusNextField(form: HTMLElement, current: Element): void {
  const fields = [...form.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const index = fields.indexOf(current as HTMLElement);

  fields[index + 1]?.focus();
}
