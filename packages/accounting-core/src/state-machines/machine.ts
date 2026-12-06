export class InvalidTransitionError extends Error {
  readonly code = 'INVALID_STATE_TRANSITION' as const;
  readonly machine: string;
  readonly from: string;
  readonly event: string;
  readonly reason: string;

  constructor(machine: string, from: string, event: string, reason: string) {
    super(`[${machine}] Illegal transition: ${from} --(${event})--> rejected (${reason})`);
    this.name = 'InvalidTransitionError';
    this.machine = machine;
    this.from = from;
    this.event = event;
    this.reason = reason;
  }
}

export interface TransitionDef<S extends string, C, Effect extends string> {
  readonly to: S;
  readonly guard?: (ctx: C) => boolean | string;
  readonly effects?: readonly Effect[];
}

export interface StateMachineDef<
  S extends string,
  E extends string,
  C = undefined,
  Effect extends string = string,
> {
  readonly name: string;
  readonly initial: S;
  readonly states: readonly S[];
  readonly events: readonly E[];
  readonly terminalStates: readonly S[];
  readonly transitions: Partial<Record<S, Partial<Record<E, TransitionDef<S, C, Effect>>>>>;
}

export interface TransitionResult<S extends string, E extends string, Effect extends string> {
  readonly machine: string;
  readonly from: S;
  readonly to: S;
  readonly event: E;
  readonly effects: readonly Effect[];
}

export function transition<S extends string, E extends string, C, Effect extends string>(
  machine: StateMachineDef<S, E, C, Effect>,
  from: S,
  event: E,
  ctx: C
): TransitionResult<S, E, Effect> {
  if (!machine.states.includes(from)) {
    throw new InvalidTransitionError(machine.name, from, event, 'unknown state');
  }

  if (machine.terminalStates.includes(from)) {
    throw new InvalidTransitionError(machine.name, from, event, 'terminal state cannot transition');
  }

  const edge = machine.transitions[from]?.[event];

  if (!edge) {
    throw new InvalidTransitionError(machine.name, from, event, 'event not allowed in current state');
  }

  if (edge.guard) {
    const verdict = edge.guard(ctx);

    if (verdict !== true) {
      const reason = typeof verdict === 'string' ? verdict : 'guard predicate rejected';

      throw new InvalidTransitionError(machine.name, from, event, reason);
    }
  }

  return { machine: machine.name, from, to: edge.to, event, effects: edge.effects ?? [] };
}

export function getAllowedEvents<S extends string, E extends string, C, Effect extends string>(
  machine: StateMachineDef<S, E, C, Effect>,
  from: S,
  ctx: C
): E[] {
  if (machine.terminalStates.includes(from)) {
    return [];
  }

  const stateEdges = machine.transitions[from];

  if (!stateEdges) {
    return [];
  }

  const allowed: E[] = [];

  for (const event of machine.events) {
    const edge = stateEdges[event];

    if (edge && (!edge.guard || edge.guard(ctx) === true)) {
      allowed.push(event);
    }
  }

  return allowed;
}
