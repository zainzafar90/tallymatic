import type { StateMachineDef } from './machine.js';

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

/* Deterministic BFS state-space model checker */
export function checkStatechart<S extends string, E extends string, C, Effect extends string>(
  machine: StateMachineDef<S, E, C, Effect>,
  invariants: readonly StatechartInvariant<S>[] = []
): StatechartModelReport<S> {
  const visited = new Map<S, string[]>([[machine.initial, [machine.initial]]]);
  const queue: S[] = [machine.initial];
  let edgeCount = 0;

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined) {
      break;
    }

    const trace = visited.get(current) ?? [current];
    const edges = machine.transitions[current];

    if (!edges) {
      continue;
    }

    for (const event of machine.events) {
      const def = edges[event];

      if (!def) {
        continue;
      }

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

    if (!edges) {
      continue;
    }

    for (const event of machine.events) {
      const def = edges[event];

      if (def) {
        lines.push(`  ${state} --> ${def.to} : ${event}`);
      }
    }
  }

  for (const terminal of machine.terminalStates) {
    lines.push(`  ${terminal} --> [*]`);
  }

  return lines.join('\n');
}
