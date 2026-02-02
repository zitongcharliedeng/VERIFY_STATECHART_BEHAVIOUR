import { createActor, type AnyStateMachine } from 'xstate';

export interface Invariant {
  name: string;
  check: () => boolean | Promise<boolean>;
}

export interface ContractResult {
  state: string;
  invariant: string;
  passed: boolean;
}

/**
 * Runs an XState machine with invariant checking on each state transition.
 * This is THE GAP-FILLER: XState has statecharts + path generation,
 * but no contract checking. This adds it.
 */
export function runWithInvariants(
  machine: AnyStateMachine,
  events: Array<{ type: string }>,
  getInvariants: (stateValue: string) => Invariant[]
): ContractResult[] {
  const actor = createActor(machine);
  const results: ContractResult[] = [];
  let error: Error | null = null;

  actor.subscribe((snapshot) => {
    const stateValue = String(snapshot.value);
    const invariants = getInvariants(stateValue);

    for (const inv of invariants) {
      const passed = inv.check();
      if (passed instanceof Promise) {
        throw new Error('Async invariants not supported in synchronous runWithInvariants. Use runWithInvariantsAsync.');
      }
      results.push({ state: stateValue, invariant: inv.name, passed });
      if (!passed) {
        error = new Error(`Invariant "${inv.name}" violated in state "${stateValue}"`);
      }
    }
  });

  actor.start();

  if (error) throw error;

  for (const event of events) {
    actor.send(event);
    if (error) throw error;
  }

  return results;
}

/**
 * Async version for invariants that need to check external state.
 */
export async function runWithInvariantsAsync(
  machine: AnyStateMachine,
  events: Array<{ type: string }>,
  getInvariants: (stateValue: string) => Invariant[]
): Promise<ContractResult[]> {
  const actor = createActor(machine);
  const results: ContractResult[] = [];

  const checkInvariants = async (stateValue: string) => {
    const invariants = getInvariants(stateValue);
    for (const inv of invariants) {
      const passed = await inv.check();
      results.push({ state: stateValue, invariant: inv.name, passed });
      if (!passed) {
        throw new Error(`Invariant "${inv.name}" violated in state "${stateValue}"`);
      }
    }
  };

  actor.start();
  await checkInvariants(String(actor.getSnapshot().value));

  for (const event of events) {
    actor.send(event);
    await checkInvariants(String(actor.getSnapshot().value));
  }

  return results;
}
