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
  return {
    machine: machine.name,
    from,
    to: edge.to,
    event,
    effects: edge.effects ?? [],
  };
}

export function getAllowedEvents<S extends string, E extends string, C, Effect extends string>(
  machine: StateMachineDef<S, E, C, Effect>,
  from: S,
  ctx: C
): E[] {
  if (machine.terminalStates.includes(from)) return [];
  const stateEdges = machine.transitions[from];
  if (!stateEdges) return [];
  const allowed: E[] = [];
  for (const event of machine.events) {
    const edge = stateEdges[event];
    if (!edge) continue;
    if (!edge.guard || edge.guard(ctx) === true) {
      allowed.push(event);
    }
  }
  return allowed;
}

export interface StatechartInvariant<S extends string> {
  readonly name: string;
  readonly check: (state: S) => boolean;
}

export interface InvariantViolation<S extends string> {
  readonly invariant: string;
  readonly state: S;
  readonly shortestTrace: string[];
}

export interface StatechartModelReport<S extends string> {
  readonly ok: boolean;
  readonly machine: string;
  readonly reachableStates: S[];
  readonly unreachableStates: S[];
  readonly terminalViolations: S[];
  readonly deadlockStates: S[];
  readonly invariantViolations: InvariantViolation<S>[];
  readonly edgeCount: number;
}

/**
 * Deterministic BFS state-space model checker (pstack /statechart style).
 * Explores every reachable state from `initial`, checks terminal absorption,
 * deadlocks, reachability, and domain invariants with shortest counterexample traces.
 */
export function checkStatechart<S extends string, E extends string, C, Effect extends string>(
  machine: StateMachineDef<S, E, C, Effect>,
  invariants: readonly StatechartInvariant<S>[] = []
): StatechartModelReport<S> {
  const visited = new Map<S, string[]>([[machine.initial, [machine.initial]]]);
  const queue: S[] = [machine.initial];
  let edgeCount = 0;

  while (queue.length > 0) {
    const current = queue.shift()!;
    const trace = visited.get(current)!;
    const edges = machine.transitions[current];
    if (!edges) continue;
    for (const event of machine.events) {
      const def = edges[event];
      if (!def) continue;
      edgeCount += 1;
      if (!visited.has(def.to)) {
        visited.set(def.to, [...trace, `--${event}--> ${def.to}`]);
        queue.push(def.to);
      }
    }
  }

  const reachableStates = Array.from(visited.keys());
  const unreachableStates = machine.states.filter((s) => !visited.has(s));
  const terminalViolations = machine.terminalStates.filter(
    (s) => Object.keys(machine.transitions[s] ?? {}).length > 0
  );
  const deadlockStates = reachableStates.filter(
    (s) => !machine.terminalStates.includes(s) && Object.keys(machine.transitions[s] ?? {}).length === 0
  );

  const invariantViolations: InvariantViolation<S>[] = [];
  for (const [state, trace] of visited.entries()) {
    for (const inv of invariants) {
      if (!inv.check(state)) {
        invariantViolations.push({ invariant: inv.name, state, shortestTrace: trace });
      }
    }
  }

  return {
    ok:
      unreachableStates.length === 0 &&
      terminalViolations.length === 0 &&
      deadlockStates.length === 0 &&
      invariantViolations.length === 0,
    machine: machine.name,
    reachableStates,
    unreachableStates,
    terminalViolations,
    deadlockStates,
    invariantViolations,
    edgeCount,
  };
}

export function toMermaidStatechart<S extends string, E extends string, C, Effect extends string>(
  machine: StateMachineDef<S, E, C, Effect>
): string {
  const lines = ['stateDiagram-v2', `  [*] --> ${machine.initial}`];
  for (const state of machine.states) {
    const edges = machine.transitions[state];
    if (!edges) continue;
    for (const event of machine.events) {
      const def = edges[event];
      if (def) lines.push(`  ${state} --> ${def.to} : ${event}`);
    }
  }
  for (const terminal of machine.terminalStates) {
    lines.push(`  ${terminal} --> [*]`);
  }
  return lines.join('\n');
}
