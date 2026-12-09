import { useRef, type FormEvent, type KeyboardEvent } from 'react';

const FIELD_SELECTOR = 'input:not([type=hidden]), select, textarea, button[aria-haspopup]';
const SKIPPED_TAGS = new Set(['TEXTAREA', 'BUTTON', 'A', 'SELECT']);
const SKIPPED_INPUT_TYPES = new Set(['button', 'submit', 'reset']);

interface FocusableLike {
  tagName: string;
  type?: string;
  disabled?: boolean;
  focus: () => void;
  getAttribute: (name: string) => string | null;
}

function isEnterAdvanceTarget(target: FocusableLike): boolean {
  if (SKIPPED_TAGS.has(target.tagName)) {
    return false;
  }

  if (target.tagName === 'INPUT' && SKIPPED_INPUT_TYPES.has(target.type ?? '')) {
    return false;
  }

  return target.getAttribute('aria-expanded') !== 'true';
}

function focusNext(fields: FocusableLike[], current: FocusableLike): void {
  const enabled = fields.filter((f) => !f.disabled);
  const index = enabled.indexOf(current);
  const next = enabled[index + 1];

  if (index >= 0 && next) {
    next.focus();
  }
}

function requestPost(form: HTMLFormElement): void {
  const post = form.querySelector<HTMLButtonElement>('button[name="post"]');

  if (post && !post.disabled) {
    form.requestSubmit(post);
  }
}

export function handlePostingKeyDown(event: KeyboardEvent<HTMLFormElement>): void {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) {
    return;
  }

  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    requestPost(event.currentTarget);

    return;
  }

  const target = event.target as unknown as FocusableLike;

  if (!isEnterAdvanceTarget(target)) {
    return;
  }

  event.preventDefault();
  focusNext(Array.from(event.currentTarget.querySelectorAll(FIELD_SELECTOR)) as unknown as FocusableLike[], target);
}

export function handlePostingSubmit(event: FormEvent<HTMLFormElement>, onPost: () => void): void {
  event.preventDefault();
  const submitter = (event.nativeEvent as SubmitEvent).submitter as { name?: string } | null;

  if (submitter?.name === 'post') {
    onPost();
  }
}

export function usePostingForm(onPost: () => unknown) {
  const inFlight = useRef(false);

  function postOnce(): void {
    if (inFlight.current) {
      return;
    }

    inFlight.current = true;
    void Promise.resolve()
      .then(onPost)
      .finally(() => {
        inFlight.current = false;
      });
  }

  return {
    formProps: {
      onSubmit: (event: FormEvent<HTMLFormElement>) => handlePostingSubmit(event, postOnce),
      onKeyDown: handlePostingKeyDown,
    },
    postButtonProps: { type: 'submit', name: 'post' } as const,
  };
}
