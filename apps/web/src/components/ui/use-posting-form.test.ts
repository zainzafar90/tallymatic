import { describe, expect, it, vi } from 'vitest';
import { handlePostingKeyDown, handlePostingSubmit } from './use-posting-form';

interface FakeField {
  tagName: string;
  type?: string;
  disabled?: boolean;
  focus: () => void;
  getAttribute: (name: string) => string | null;
}

function field(tagName: string, attrs: Record<string, string> = {}): FakeField {
  return { tagName, type: attrs.type, focus: vi.fn(), getAttribute: (name) => attrs[name] ?? null };
}

function keyEvent(target: FakeField, fields: FakeField[], init: { key?: string; ctrlKey?: boolean; metaKey?: boolean } = {}) {
  const preventDefault = vi.fn();
  const requestSubmit = vi.fn();
  const postButton = { disabled: false };
  const event = {
    key: init.key ?? 'Enter',
    ctrlKey: Boolean(init.ctrlKey),
    metaKey: Boolean(init.metaKey),
    target,
    currentTarget: { querySelectorAll: () => fields, querySelector: () => postButton, requestSubmit },
    nativeEvent: { isComposing: false },
    preventDefault,
  };

  return { event: event as unknown as Parameters<typeof handlePostingKeyDown>[0], preventDefault, requestSubmit, postButton };
}

function submitEvent(submitterName: string | null) {
  const preventDefault = vi.fn();
  const submitter = submitterName === null ? null : { name: submitterName };
  const event = { preventDefault, nativeEvent: { submitter } };

  return { event: event as unknown as Parameters<typeof handlePostingSubmit>[0], preventDefault };
}

describe('posting form guards', () => {
  it('Enter in a text input does not post and focuses the next field', () => {
    const onPost = vi.fn();
    const a = field('INPUT', { type: 'text' });
    const b = field('INPUT', { type: 'text' });
    const { event, preventDefault } = keyEvent(a, [a, b]);

    handlePostingKeyDown(event);

    expect(onPost).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalled();
    expect(b.focus).toHaveBeenCalled();
  });

  it('Enter inside a textarea is left alone', () => {
    const onPost = vi.fn();
    const area = field('TEXTAREA');
    const { event, preventDefault } = keyEvent(area, [area]);

    handlePostingKeyDown(event);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(onPost).not.toHaveBeenCalled();
  });

  it('Enter in an open combobox is left to the combobox', () => {
    const combo = field('INPUT', { role: 'combobox', 'aria-expanded': 'true' });
    const { event, preventDefault } = keyEvent(combo, [combo]);

    handlePostingKeyDown(event);

    expect(preventDefault).not.toHaveBeenCalled();
  });

  it('Ctrl+Enter and Cmd+Enter submit through the post button', () => {
    const a = field('INPUT', { type: 'text' });
    const ctrl = keyEvent(a, [a], { ctrlKey: true });
    const meta = keyEvent(a, [a], { metaKey: true });

    handlePostingKeyDown(ctrl.event);
    handlePostingKeyDown(meta.event);

    expect(ctrl.requestSubmit).toHaveBeenCalledWith(ctrl.postButton);
    expect(meta.requestSubmit).toHaveBeenCalledWith(meta.postButton);
  });

  it('Ctrl+Enter does nothing while the post button is disabled', () => {
    const a = field('INPUT', { type: 'text' });
    const ctrl = keyEvent(a, [a], { ctrlKey: true });

    ctrl.postButton.disabled = true;
    handlePostingKeyDown(ctrl.event);

    expect(ctrl.requestSubmit).not.toHaveBeenCalled();
  });

  it('submit posts only from the post button', () => {
    const onPost = vi.fn();

    handlePostingSubmit(submitEvent(null).event, onPost);
    handlePostingSubmit(submitEvent('other').event, onPost);
    expect(onPost).not.toHaveBeenCalled();

    const { event, preventDefault } = submitEvent('post');

    handlePostingSubmit(event, onPost);
    expect(preventDefault).toHaveBeenCalled();
    expect(onPost).toHaveBeenCalledTimes(1);
  });
});
