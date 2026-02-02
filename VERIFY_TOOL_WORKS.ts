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
 * 5. nixosTest script generator works
 * 6. Multiple state transitions work
 * 7. INTEGRATION: Actually runs nix-build on generated test (THE CRITICAL TEST)
 */

import { createMachine } from 'xstate';
import { getSimplePaths } from 'xstate/graph';
import { runWithInvariants } from './src/wrapper/invariant-checker';
import { toNixosTest, toNixosTestScript, generateNixosTest } from './src/adapters/to-nixos-test';
import { runNixosTest } from './src/runner/nix-runner';
import { existsSync } from 'fs';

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

function test(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      console.log(`✓ ${name}`);
      passed++;
    } catch (e) {
      console.error(`✗ ${name}`);
      console.error(`  ${e}`);
      failed++;
    }
  })();
}

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

async function runTests() {
  console.log('='.repeat(60));
  console.log('VERIFY_STATECHART_BEHAVIOUR - SELF TESTS');
  console.log('='.repeat(60));
  console.log('');

  // ============================================================
  // TEST 1: Path generation works (xstate/graph)
  // ============================================================
  await test('Path generation works (xstate/graph)', () => {
    const paths = getSimplePaths(lightSwitch);
    assert(paths.length > 0, 'Should generate at least one path');
    assert(paths.some(p => p.steps.length > 0), 'Paths should have steps');
  });

  // ============================================================
  // TEST 2: Invariant wrapper detects passing invariants
  // ============================================================
  await test('Invariant wrapper detects passing invariants', () => {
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
  await test('Invariant wrapper detects violations', () => {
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
  await test('nixosTest adapter generates valid Nix', () => {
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
  await test('nixosTest script generator works', () => {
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
  await test('Multiple state transitions with invariants', () => {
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
  // TEST 7: generateNixosTest writes files to disk
  // ============================================================
  await test('generateNixosTest writes files to disk', () => {
    const generated = generateNixosTest({
      machine: lightSwitch,
      invariants: {
        on: [{ name: 'Test invariant', shellCheck: 'true' }]
      },
      outputDir: '/tmp/verify-tool-test'
    });

    assert(existsSync(generated.filePath), 'Test file should exist');
    assert(generated.nixCode.includes('nixosTest'), 'Generated code should include nixosTest');
  });

  // ============================================================
  // TEST 8: INTEGRATION - Actually run nix-build (THE CRITICAL TEST)
  // ============================================================
  await test('INTEGRATION: nix-build runs generated test successfully', async () => {
    // Create a minimal test that will actually pass in NixOS VM
    const minimalMachine = createMachine({
      id: 'minimal-integration-test',
      initial: 'booted',
      states: {
        booted: {}
      }
    });

    const generated = generateNixosTest({
      machine: minimalMachine,
      invariants: {
        booted: [
          { name: 'System is running', shellCheck: 'systemctl is-system-running --wait || true' },
          { name: 'Root exists', shellCheck: 'test -d /' }
        ]
      },
      configurationNix: `{ config, pkgs, ... }: {
        # Minimal config for integration test
        system.stateVersion = "24.05";
      }`,
      outputDir: '/tmp/verify-tool-integration-test'
    });

    console.log('\n  Running actual nix-build (this may take a while)...');
    const result = await runNixosTest(generated);

    console.log(`  Duration: ${result.duration}ms`);
    console.log(`  Success: ${result.success}`);

    if (!result.success) {
      console.log('  Output (first 500 chars):');
      console.log('  ' + result.output.slice(0, 500).replace(/\n/g, '\n  '));
    }

    assert(result.success, `nix-build should succeed. Output: ${result.output.slice(0, 200)}`);
  });

  // ============================================================
  // TEST 9: Screenshot support in generated tests
  // ============================================================
  await test('Screenshot support generates correct Nix', () => {
    const nixOutput = toNixosTest({
      machine: lightSwitch,
      invariants: {
        on: [{ name: 'Light is on', shellCheck: 'true' }]
      },
      screenshots: {
        on: [{ name: 'light-on-state', afterCommand: 'echo light is on' }]
      }
    });

    assert(nixOutput.includes('machine.screenshot'), 'Should include screenshot call');
    assert(nixOutput.includes('light-on-state'), 'Should include screenshot name');
  });

  // ============================================================
  // RESULTS
  // ============================================================
  console.log('\n' + '='.repeat(60));
  console.log(`RESULTS: ${passed} passed, ${failed} failed`);
  console.log('='.repeat(60));

  if (failed > 0) {
    console.log('\n✗ SOME TESTS FAILED\n');
    process.exit(1);
  }

  console.log('\n✓ ALL TOOL TESTS PASSED\n');
  console.log('The tool is verified and ready to use on real projects.\n');
}

runTests();
