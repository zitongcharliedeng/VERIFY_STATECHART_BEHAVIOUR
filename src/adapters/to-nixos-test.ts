import { getSimplePaths } from 'xstate/graph';
import type { AnyStateMachine } from 'xstate';

export interface NixosInvariant {
  name: string;
  shellCheck: string;  // bash command that returns 0 on success
}

export interface NixosTestConfig {
  machine: AnyStateMachine;
  invariants: Record<string, NixosInvariant[]>;
  configurationPath?: string;  // path to NixOS configuration.nix
}

/**
 * Converts an XState machine + invariants → nixosTest Nix expression.
 *
 * This is an ADAPTER: takes the universal format (XState + invariants)
 * and outputs something a specific test runner can execute (nixosTest).
 */
export function toNixosTest(config: NixosTestConfig): string {
  const { machine, invariants, configurationPath = './configuration.nix' } = config;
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
    testScript += `\n    # State: ${stateValue}`;
    for (const inv of stateInvariants) {
      testScript += `\n    # Invariant: ${inv.name}`;
      testScript += `\n    machine.succeed("${inv.shellCheck.replace(/"/g, '\\"')}")`;
    }
  }

  return `{ pkgs, ... }:

pkgs.nixosTest {
  name = "${machine.id || 'statechart-test'}";

  nodes.machine = { ... }: {
    imports = [ ${configurationPath} ];
  };

  testScript = ''${testScript}
  '';
}
`;
}

/**
 * Generates a simpler test script (just the Python code, not full Nix).
 * Useful for debugging or integrating with existing nixosTest setups.
 */
export function toNixosTestScript(config: NixosTestConfig): string {
  const { machine, invariants } = config;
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

        if (stateInvariants.length > 0) {
          script += `\n# State: ${stateValue}\n`;
          for (const inv of stateInvariants) {
            script += `# ${inv.name}\n`;
            script += `machine.succeed("${inv.shellCheck.replace(/"/g, '\\"')}")\n`;
          }
        }
      }
    }
  }

  return script;
}
