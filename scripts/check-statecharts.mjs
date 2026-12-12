import process from 'node:process';
import { URL } from 'node:url';
import { createRequire } from 'node:module';

const api = createRequire(new URL('../apps/api/package.json', import.meta.url));
const core = api('tsx/cjs/api').require('../packages/accounting-core/src/state-machines/index.ts', import.meta.url);

function combinations(keys) {
  return keys.reduce((items, key) => items.flatMap(item => [true, false].map(value => ({
    ...item,
    [key]: value,
  }))), [{}]);
}

function order(qtyReceived, qtyBilled, allowOverbilling = false) {
  return { lines: [{ lineNo: 1, qtyOrdered: 10, qtyReceived, qtyBilled }], allowOverbilling };
}

function amounts(balanceDueMinor, paidMinor, creditedMinor) {
  return { balanceDueMinor, paidMinor, creditedMinor };
}

const contexts = {
  claimMachine: combinations(['warrantyEligible', 'managerOverride', 'hasRmaOutcome']),
  journalMachine: combinations(['isBalanced', 'lockDatePassed', 'hasReversalEntryId']),
  settlementMachine: [
    amounts(100n, 0n, 0n), amounts(60n, 40n, 0n), amounts(60n, 0n, 40n),
    amounts(0n, 100n, 0n), amounts(0n, 0n, 100n), amounts(0n, 60n, 40n),
  ],
  salesOrderMachine: [
    { lines: [] },
    ...[['0', '0'], ['1', '0'], ['2', '0'], ['1', '1'], ['2', '1'], ['2', '2']].map(([qtyDispatched, qtyInvoiced]) => ({
      lines: [{ qtyOrdered: '2', qtyDispatched, qtyInvoiced }],
    })),
  ],
  goodsReceiptMachine: combinations(['hasUnbilled', 'hasBills', 'stockIntact']),
  orderMachine: [
    order(0, 0), order(5, 0), order(10, 5), order(10, 10), order(10, 11), order(10, 11, true),
    { lines: [] }, order(-1, 0), { lines: [...order(10, 10).lines, { ...order(0, 0).lines[0], lineNo: 2 }] },
  ],
  quotationMachine: [{ lineCount: 1 }, { lineCount: 0 }, {}],
  pdcMachine: [{ clearedSettlementId: 'example' }, {}],
  lcMachine: combinations(['hasSettlementJournal']),
  fixedAssetMachine: [{ remainingDepreciableMinor: 1n }, { remainingDepreciableMinor: 0n }],
};

function evaluate(machine, state, event, ctx) {
  try {
    const { to, effects } = core.transition(machine, state, event, ctx);

    return { to, effects };
  } catch (error) {
    if (!(error instanceof core.InvalidTransitionError)) {
      throw error;
    }

    return { reason: error.reason };
  }
}

function audit([key, machine]) {
  const { name, initial, states, events, terminalStates, transitions } = machine;
  const graph = core.checkStatechart(machine);
  const problems = [];
  const cases = contexts[key] ?? [];
  const edges = new Map();
  const pairs = states.length * events.length;

  if (!cases.length) {
    problems.push('Missing example inputs');
  }

  if (!states.includes(initial) || terminalStates.some(s => !states.includes(s))) {
    problems.push('Unknown initial or terminal state');
  }

  if (new Set(states).size !== states.length || new Set(events).size !== events.length) {
    problems.push('Duplicate state or event');
  }

  for (const [from, table] of Object.entries(transitions)) {
    for (const [event, edge] of Object.entries(table)) {
      const id = from + '/' + event;

      if (!states.includes(from) || !events.includes(event) || !states.includes(edge.to)) {
        problems.push('Undeclared state or event at ' + id);
      }

      edges.set(id, { guarded: !!edge.guard, accepted: 0, rejected: 0 });
    }
  }

  for (const state of graph.unreachableStates) {
    problems.push('Unreachable state ' + state);
  }

  for (const state of graph.terminalViolations) {
    problems.push('Edge out of terminal state ' + state);
  }

  for (const state of graph.deadlockStates) {
    problems.push('Deadlock at ' + state);
  }

  const runs = cases.map((ctx, index) => {
    const matrix = {};

    for (const state of states) {
      const allowed = new Set(core.getAllowedEvents(machine, state, ctx));

      matrix[state] = events.map(event => {
        const id = state + '/' + event;
        const edge = transitions[state]?.[event];
        const counts = edges.get(id);
        const result = evaluate(machine, state, event, ctx);
        const accepted = 'to' in result;

        if (allowed.has(event) !== accepted) {
          problems.push('Allowed events disagree at ' + id + ' example ' + (index + 1));
        }

        if (accepted && (!edge || terminalStates.includes(state) || result.to !== edge.to ||
          JSON.stringify(result.effects) !== JSON.stringify(edge.effects ?? []))) {
          problems.push('Unexpected transition at ' + id);
        }

        if (counts) {
          counts[accepted ? 'accepted' : 'rejected'] += 1;
        }

        return result;
      });
    }

    return { ctx, matrix };
  });

  for (const [id, edge] of edges) {
    if (!edge.accepted || (edge.guarded && !edge.rejected) || (!edge.guarded && edge.rejected)) {
      problems.push('Review edge or example inputs at ' + id);
    }
  }

  return {
    key, name, initial, states, events, terminalStates, pairs, edgeCount: edges.size,
    checks: pairs * cases.length, graph, problems: [...new Set(problems)], runs,
    mermaid: core.toMermaidStatechart(machine),
  };
}

const machines = Object.entries(core)
  .filter(([key, value]) => key.endsWith('Machine') && value?.transitions)
  .map(audit);
const missing = Object.keys(contexts).filter(name => !machines.some(machine => machine.key === name));

if (missing.length) {
  throw new Error('Missing machine exports ' + missing.join(', '));
}

if (process.argv.includes('--json')) {
  process.stdout.write(JSON.stringify(machines, (_, v) => typeof v === 'bigint' ? String(v) : v) + '\n');
} else {
  for (const machine of machines) {
    const result = machine.problems.join(', ') || 'OK';

    process.stdout.write([machine.name, machine.pairs + ' pairs', machine.checks + ' cases', result].join(' | ') + '\n');
  }

  const sum = field => machines.reduce((total, machine) => total + machine[field], 0);

  process.stdout.write(machines.length + ' models, ' + sum('pairs') + ' pairs, ' + sum('checks') + ' cases\n');
}

if (machines.some(machine => machine.problems.length)) {
  process.exitCode = 1;
}
