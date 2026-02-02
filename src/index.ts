// VERIFY_STATECHART_BEHAVIOUR
// A statechart testing tool that adds invariant checking to XState
// and ACTUALLY RUNS the tests (not just generates code)

export {
  runWithInvariants,
  runWithInvariantsAsync,
  type Invariant,
  type ContractResult
} from './wrapper/invariant-checker';

export {
  toNixosTest,
  toNixosTestScript,
  generateNixosTest,
  type NixosInvariant,
  type NixosTestConfig,
  type ScreenshotCheck,
  type GeneratedTest
} from './adapters/to-nixos-test';

export {
  runNixosTest,
  runFlakeCheck,
  verifyScreenshots,
  type TestResult
} from './runner/nix-runner';
