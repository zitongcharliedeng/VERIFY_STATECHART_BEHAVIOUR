#!/usr/bin/env bun
/**
 * VERIFY_TOOL_WORKS.ts
 *
 * This file tests the statechart testing tool ITSELF.
 * The tool must pass its own tests before being used on other projects.
 *
 * Tests:
 * 1. Path generation works (via xstate/graph)
 * 2. Invariant wrapper detects passing invariants
 * 3. Invariant wrapper detects violations
 * 4. nixosTest adapter generates valid Nix
 */

import { createMachine } from 'xstate';
import { getSimplePaths } from 'xstate/graph';
import { runWithInvariants } from './src/wrapper/invariant-checker';
import { toNixosTest, toNixosTestScript } from './src/adapters/to-nixos-test';

// ============================================================
// TEST MACHINE (simple on/off for testing the tool itself)
// ============================================================
const lightSwitch = createMachine({
  id: 'light-switch',
  initial: 'off',
  states: {
    off: { on: { TURN_ON: 'on' } },
    on: { on: { TURN_OFF: 'off' } }
  }
});

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (e) {
    console.error(`✗ ${name}`);
    console.error(`  ${e}`);
    failed++;
  }
}

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

// ============================================================
// TEST 1: Path generation works (xstate/graph)
// ============================================================
test('Path generation works (xstate/graph)', () => {
  const paths = getSimplePaths(lightSwitch);
  assert(paths.length > 0, 'Should generate at least one path');
  assert(paths.some(p => p.steps.length > 0), 'Paths should have steps');
});

// ============================================================
// TEST 2: Invariant wrapper detects passing invariants
// ============================================================
test('Invariant wrapper detects passing invariants', () => {
  const results = runWithInvariants(
    lightSwitch,
    [{ type: 'TURN_ON' }],
    (state) => state === 'on'
      ? [{ name: 'light is on', check: () => true }]
      : []
  );
  assert(results.length > 0, 'Should have results');
  assert(results.every(r => r.passed), 'All invariants should pass');
});

// ============================================================
// TEST 3: Invariant wrapper detects violations
// ============================================================
test('Invariant wrapper detects violations', () => {
  let caught = false;
  try {
    runWithInvariants(
      lightSwitch,
      [{ type: 'TURN_ON' }],
      (state) => state === 'on'
        ? [{ name: 'impossible condition', check: () => false }]
        : []
    );
  } catch (e) {
    caught = true;
    assert(
      (e as Error).message.includes('violated'),
      'Error should mention violation'
    );
  }
  assert(caught, 'Should throw on invariant violation');
});

// ============================================================
// TEST 4: nixosTest adapter generates valid Nix expression
// ============================================================
test('nixosTest adapter generates valid Nix', () => {
  const nixOutput = toNixosTest({
    machine: lightSwitch,
    invariants: {
      on: [{ name: 'Light is on', shellCheck: 'test -f /tmp/light-on' }]
    }
  });
  assert(nixOutput.includes('nixosTest'), 'Should generate nixosTest');
  assert(nixOutput.includes('machine.succeed'), 'Should include succeed calls');
  assert(nixOutput.includes('light-switch'), 'Should include machine id');
  assert(nixOutput.includes('Light is on'), 'Should include invariant name');
});

// ============================================================
// TEST 5: nixosTest script generator works
// ============================================================
test('nixosTest script generator works', () => {
  const script = toNixosTestScript({
    machine: lightSwitch,
    invariants: {
      on: [
        { name: 'Light is on', shellCheck: 'test -f /tmp/light-on' },
        { name: 'Power flowing', shellCheck: 'cat /sys/power/state' }
      ]
    }
  });
  assert(script.includes('machine.start()'), 'Should start machine');
  assert(script.includes('wait_for_unit'), 'Should wait for boot');
  assert(script.includes('Light is on'), 'Should include invariant names');
});

// ============================================================
// TEST 6: Multiple state transitions work
// ============================================================
test('Multiple state transitions with invariants', () => {
  const results = runWithInvariants(
    lightSwitch,
    [{ type: 'TURN_ON' }, { type: 'TURN_OFF' }, { type: 'TURN_ON' }],
    (state) => {
      if (state === 'on') return [{ name: 'is on', check: () => true }];
      if (state === 'off') return [{ name: 'is off', check: () => true }];
      return [];
    }
  );
  assert(results.length >= 3, 'Should check invariants at each state');
});

// ============================================================
// RESULTS
// ============================================================
console.log('\n' + '='.repeat(50));
console.log(`RESULTS: ${passed} passed, ${failed} failed`);
console.log('='.repeat(50));

if (failed > 0) {
  process.exit(1);
}

console.log('\n✓ ALL TOOL TESTS PASSED\n');
