import { getSimplePaths } from 'xstate/graph';
import type { AnyStateMachine } from 'xstate';
import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';

export interface NixosInvariant {
  name: string;
  shellCheck: string;  // bash command that returns 0 on success
}

export interface ScreenshotCheck {
  name: string;
  afterCommand?: string;  // optional command to run before screenshot
}

export interface NixosTestConfig {
  machine: AnyStateMachine;
  invariants: Record<string, NixosInvariant[]>;
  screenshots?: Record<string, ScreenshotCheck[]>;  // visual verification
  configurationNix?: string;  // inline NixOS configuration
  outputDir?: string;  // where to write generated files
}

export interface GeneratedTest {
  nixCode: string;
  filePath: string;
  screenshotDir: string;
}

/**
 * Converts an XState machine + invariants → nixosTest Nix expression.
 *
 * This generates a COMPLETE, RUNNABLE test - not just a string.
 */
export function toNixosTest(config: NixosTestConfig): string {
  const { machine, invariants, screenshots = {}, configurationNix } = config;
  const paths = getSimplePaths(machine);

  const allStatesWithInvariants = new Set<string>();
  for (const path of paths) {
    for (const step of path.steps) {
      const stateValue = String(step.state.value);
      if (invariants[stateValue]?.length > 0) {
        allStatesWithInvariants.add(stateValue);
      }
    }
  }

  let testScript = `
    machine.start()
    machine.wait_for_unit("multi-user.target")
`;

  // Generate invariant checks for each state
  for (const stateValue of allStatesWithInvariants) {
    const stateInvariants = invariants[stateValue] || [];
    const stateScreenshots = screenshots[stateValue] || [];

    testScript += `\n    # State: ${stateValue}`;

    for (const inv of stateInvariants) {
      testScript += `\n    # Invariant: ${inv.name}`;
      testScript += `\n    machine.succeed("${inv.shellCheck.replace(/"/g, '\\"')}")`;
    }

    // Add screenshot captures for visual verification
    for (const ss of stateScreenshots) {
      if (ss.afterCommand) {
        testScript += `\n    machine.succeed("${ss.afterCommand.replace(/"/g, '\\"')}")`;
      }
      testScript += `\n    machine.screenshot("${ss.name}")`;
    }
  }

  testScript += `\n    print("✓ All invariants passed")`;

  const nodeConfig = configurationNix || `{ config, pkgs, ... }: {
    # Default minimal config - override with configurationNix
  }`;

  return `{ pkgs ? import <nixpkgs> {} }:

pkgs.testers.nixosTest {
  name = "${machine.id || 'statechart-test'}";

  nodes.machine = ${nodeConfig};

  testScript = ''${testScript}
  '';
}
`;
}

/**
 * Generates AND WRITES a complete nixosTest to disk.
 * Returns the path so you can run it.
 */
export function generateNixosTest(config: NixosTestConfig): GeneratedTest {
  const outputDir = config.outputDir || '/tmp/statechart-nixos-test';
  const screenshotDir = join(outputDir, 'screenshots');
  const filePath = join(outputDir, 'test.nix');

  // Ensure directories exist
  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }
  if (!existsSync(screenshotDir)) {
    mkdirSync(screenshotDir, { recursive: true });
  }

  const nixCode = toNixosTest(config);
  writeFileSync(filePath, nixCode);

  return { nixCode, filePath, screenshotDir };
}

/**
 * Generates a simpler test script (just the Python code, not full Nix).
 * Useful for debugging or integrating with existing nixosTest setups.
 */
export function toNixosTestScript(config: NixosTestConfig): string {
  const { machine, invariants, screenshots = {} } = config;
  const paths = getSimplePaths(machine);

  let script = `# Auto-generated from XState machine: ${machine.id || 'unknown'}\n`;
  script += `# Paths: ${paths.length}\n\n`;
  script += `machine.start()\nmachine.wait_for_unit("multi-user.target")\n`;

  const checkedStates = new Set<string>();

  for (const path of paths) {
    script += `\n# Path: ${path.steps.map(s => s.state.value).join(' → ')}\n`;

    for (const step of path.steps) {
      const stateValue = String(step.state.value);

      if (!checkedStates.has(stateValue)) {
        checkedStates.add(stateValue);
        const stateInvariants = invariants[stateValue] || [];
        const stateScreenshots = screenshots[stateValue] || [];

        if (stateInvariants.length > 0 || stateScreenshots.length > 0) {
          script += `\n# State: ${stateValue}\n`;

          for (const inv of stateInvariants) {
            script += `# ${inv.name}\n`;
            script += `machine.succeed("${inv.shellCheck.replace(/"/g, '\\"')}")\n`;
          }

          for (const ss of stateScreenshots) {
            if (ss.afterCommand) {
              script += `machine.succeed("${ss.afterCommand.replace(/"/g, '\\"')}")\n`;
            }
            script += `machine.screenshot("${ss.name}")\n`;
          }
        }
      }
    }
  }

  script += `\nprint("✓ All invariants passed")\n`;
  return script;
}
