import { $ } from 'bun';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import type { GeneratedTest } from '../adapters/to-nixos-test';

export interface TestResult {
  success: boolean;
  output: string;
  screenshots: string[];  // paths to captured screenshots
  duration: number;  // milliseconds
}

/**
 * Actually runs a generated nixosTest using nix-build.
 * This is what was MISSING - the bridge from generated code to execution.
 */
export async function runNixosTest(generated: GeneratedTest): Promise<TestResult> {
  const startTime = Date.now();

  console.log('='.repeat(60));
  console.log('RUNNING NIXOS VM TEST');
  console.log('='.repeat(60));
  console.log(`Test file: ${generated.filePath}`);
  console.log(`Screenshot dir: ${generated.screenshotDir}`);
  console.log('');

  try {
    // Run nix-build on the generated test
    const result = await $`nix-build ${generated.filePath} --no-out-link 2>&1`.text();

    const duration = Date.now() - startTime;

    // Check for screenshots in the output directory
    const screenshots: string[] = [];
    if (existsSync(generated.screenshotDir)) {
      const files = readdirSync(generated.screenshotDir);
      for (const file of files) {
        if (file.endsWith('.png') || file.endsWith('.jpg')) {
          screenshots.push(join(generated.screenshotDir, file));
        }
      }
    }

    // Also check the nix store result for screenshots
    const storePathMatch = result.match(/\/nix\/store\/[a-z0-9]+-[^\s\n]+/);
    if (storePathMatch) {
      const storePath = storePathMatch[0];
      const storeScreenshotDir = join(storePath, 'screenshots');
      if (existsSync(storeScreenshotDir)) {
        const files = readdirSync(storeScreenshotDir);
        for (const file of files) {
          if (file.endsWith('.png') || file.endsWith('.jpg')) {
            screenshots.push(join(storeScreenshotDir, file));
          }
        }
      }
    }

    const success = result.includes('All invariants passed') || !result.includes('error:');

    return {
      success,
      output: result,
      screenshots,
      duration
    };
  } catch (error) {
    const duration = Date.now() - startTime;
    return {
      success: false,
      output: String(error),
      screenshots: [],
      duration
    };
  }
}

/**
 * Runs nix flake check - for testing flake-based configurations
 */
export async function runFlakeCheck(flakePath: string): Promise<TestResult> {
  const startTime = Date.now();

  console.log('='.repeat(60));
  console.log('RUNNING NIX FLAKE CHECK');
  console.log('='.repeat(60));
  console.log(`Flake path: ${flakePath}`);
  console.log('');

  try {
    const result = await $`nix flake check ${flakePath} --print-build-logs 2>&1`.text();
    const duration = Date.now() - startTime;

    // Look for test output in the logs
    const success = !result.includes('error:') && !result.includes('FAILED');

    return {
      success,
      output: result,
      screenshots: [],
      duration
    };
  } catch (error) {
    const duration = Date.now() - startTime;
    return {
      success: false,
      output: String(error),
      screenshots: [],
      duration
    };
  }
}

/**
 * Verifies screenshots against expected oracles.
 * Uses simple image comparison - if images exist in expected/ dir,
 * compares them to actual screenshots.
 */
export async function verifyScreenshots(
  actualScreenshots: string[],
  expectedDir: string
): Promise<{ passed: boolean; results: Array<{ name: string; match: boolean; diff?: string }> }> {
  const results: Array<{ name: string; match: boolean; diff?: string }> = [];

  if (!existsSync(expectedDir)) {
    console.log(`No expected screenshots dir at ${expectedDir} - skipping visual verification`);
    return { passed: true, results };
  }

  for (const actualPath of actualScreenshots) {
    const filename = actualPath.split('/').pop()!;
    const expectedPath = join(expectedDir, filename);

    if (!existsSync(expectedPath)) {
      console.log(`No expected screenshot for ${filename} - treating as new baseline`);
      results.push({ name: filename, match: true });
      continue;
    }

    // Simple binary comparison - for real visual testing you'd use
    // something like pixelmatch or ImageMagick
    const actual = readFileSync(actualPath);
    const expected = readFileSync(expectedPath);

    const match = actual.equals(expected);
    results.push({
      name: filename,
      match,
      diff: match ? undefined : `Screenshots differ: ${actualPath} vs ${expectedPath}`
    });
  }

  const passed = results.every(r => r.match);
  return { passed, results };
}
