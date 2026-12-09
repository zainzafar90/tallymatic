import { describe, expect, it } from 'vitest';
import { classifyReceiveKey, type ReceiveKeyEvent } from './receive-payment-keys';

const base: ReceiveKeyEvent = { key: 'Enter', ctrlKey: false, metaKey: false, defaultPrevented: false, targetTag: 'INPUT' };

describe('classifyReceiveKey', () => {
  it('advances on Enter in a field and never posts', () => {
    expect(classifyReceiveKey(base)).toBe('advance');
  });

  it('posts on Ctrl+Enter and Cmd+Enter', () => {
    expect(classifyReceiveKey({ ...base, ctrlKey: true })).toBe('post');
    expect(classifyReceiveKey({ ...base, metaKey: true })).toBe('post');
  });

  it('leaves buttons and handled keys alone', () => {
    expect(classifyReceiveKey({ ...base, targetTag: 'BUTTON' })).toBe('ignore');
    expect(classifyReceiveKey({ ...base, defaultPrevented: true })).toBe('ignore');
    expect(classifyReceiveKey({ ...base, key: 'a' })).toBe('ignore');
  });
});
