/**
 * Offline CLI Matrix Integration Suite.
 *
 * Spawns the compiled `dist/cjs/cli/index.js` binary (falling back to
 * `bun src/cli/index.ts` when `dist/` has not been built yet, so tests never
 * silently skip) and verifies across EVERY registered top-level command:
 *   1. Root `--help` and `--help-json` surface the complete command tree
 *   2. Every top-level command supports `--help-json` (exit 0 + valid JSON tree)
 *   3. Every top-level command supports `--help` (exit 0 + Usage/help text)
 *   4. Invalid flags, unknown commands, and malformed JSON inputs exit non-zero
 *      with a structured JSON error envelope `{ ok: false, error: { code, message } }`
 *   5. 18-decimal `abadge` defaults + legacy 9-decimal `ubadge` read compatibility via `bb amount to-raw` / `to-display`
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';

const SDK_ROOT = path.resolve(__dirname, '../../..');
const DIST_CLI_ENTRY = path.join(SDK_ROOT, 'dist/cjs/cli/index.js');
const SRC_CLI_ENTRY = path.join(SDK_ROOT, 'src/cli/index.ts');

interface CliRunResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function getCliCommand(): { cmd: string; baseArgs: string[] } {
  if (fs.existsSync(DIST_CLI_ENTRY)) {
    return { cmd: 'node', baseArgs: [DIST_CLI_ENTRY] };
  }
  return { cmd: 'bun', baseArgs: [SRC_CLI_ENTRY] };
}

function runCliAsync(args: string[], stdin?: string): Promise<CliRunResult> {
  const { cmd, baseArgs } = getCliCommand();
  return new Promise((resolve) => {
    const child = execFile(
      cmd,
      [...baseArgs, ...args],
      {
        cwd: SDK_ROOT,
        maxBuffer: 8 * 1024 * 1024,
        timeout: 30_000,
        env: { ...process.env, BB_QUIET: '1' }
      },
      (error, stdout, stderr) => {
        const exitCode =
          error && typeof (error as any).code === 'number'
            ? (error as any).code
            : error
              ? 1
              : 0;
        resolve({
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          exitCode
        });
      }
    );
    if (stdin !== undefined && child.stdin) {
      child.stdin.write(stdin);
      child.stdin.end();
    }
  });
}

async function runPool<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => next()));
  return results;
}

function parseErrorEnvelope(stdout: string, label: string): { ok: boolean; error: { code: string; message: string } } {
  let parsed: any;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new Error(`${label}: expected structured JSON error envelope on stdout, got: ${stdout.slice(0, 400)}`);
  }
  expect(parsed.ok).toBe(false);
  expect(parsed.error).toBeDefined();
  expect(typeof parsed.error.code).toBe('string');
  expect(parsed.error.code.length).toBeGreaterThan(0);
  expect(typeof parsed.error.message).toBe('string');
  expect(parsed.error.message.length).toBeGreaterThan(0);
  return parsed;
}

describe('Offline CLI Matrix Integration Suite', () => {
  let topLevelCommands: Array<{ name: string; description: string }> = [];

  beforeAll(async () => {
    const res = await runCliAsync(['--help-json']);
    expect(res.exitCode).toBe(0);
    const tree = JSON.parse(res.stdout);
    expect(Array.isArray(tree.commands)).toBe(true);
    expect(tree.commands.length).toBeGreaterThan(30);
    topLevelCommands = tree.commands.map((c: any) => ({
      name: String(c.name),
      description: String(c.description ?? '')
    }));
  }, 30_000);

  it('root --help and --version exit 0 with grouped help and semver', async () => {
    const [helpRes, verRes] = await Promise.all([runCliAsync(['--help']), runCliAsync(['--version'])]);
    expect(helpRes.exitCode).toBe(0);
    expect(helpRes.stdout).toContain('Usage:');
    expect(helpRes.stdout).toContain('Commands:');
    expect(helpRes.stdout).toContain('build');
    expect(helpRes.stdout).toContain('check');

    expect(verRes.exitCode).toBe(0);
    expect(verRes.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  }, 20_000);

  it('every registered top-level command supports --help-json cleanly', async () => {
    expect(topLevelCommands.length).toBeGreaterThan(30);

    const failures: string[] = [];
    await runPool(topLevelCommands, 4, async (cmd) => {
      const res = await runCliAsync([cmd.name, '--help-json']);
      if (res.exitCode !== 0) {
        failures.push(`${cmd.name} --help-json exited ${res.exitCode}: ${res.stderr.slice(0, 200)}`);
        return;
      }
      try {
        const parsed = JSON.parse(res.stdout);
        if (!Array.isArray(parsed.commands) || parsed.commands.length === 0) {
          failures.push(`${cmd.name} --help-json missing non-empty commands[]`);
          return;
        }
        if (parsed.commands[0].name !== cmd.name) {
          failures.push(`${cmd.name} --help-json returned command "${parsed.commands[0].name}"`);
        }
      } catch (e: any) {
        failures.push(`${cmd.name} --help-json invalid JSON: ${e?.message ?? e}`);
      }
    });

    if (failures.length > 0) {
      throw new Error(`--help-json failures across top-level commands:\n${failures.join('\n')}`);
    }
  }, 60_000);

  it('every registered top-level command supports --help cleanly', async () => {
    expect(topLevelCommands.length).toBeGreaterThan(30);

    const failures: string[] = [];
    await runPool(topLevelCommands, 4, async (cmd) => {
      const res = await runCliAsync([cmd.name, '--help']);
      if (res.exitCode !== 0) {
        failures.push(`${cmd.name} --help exited ${res.exitCode}: ${(res.stderr || res.stdout).slice(0, 200)}`);
        return;
      }
      if (!/Usage:/i.test(res.stdout)) {
        failures.push(`${cmd.name} --help output missing "Usage:": ${res.stdout.slice(0, 150)}`);
      }
    });

    if (failures.length > 0) {
      throw new Error(`--help failures across top-level commands:\n${failures.join('\n')}`);
    }
  }, 60_000);

  it('invalid flags and unknown commands return non-zero exit code + structured JSON error envelope', async () => {
    const invalidFlagTargets = [
      ['definitely-nonexistent-command'],
      ['build', '--no-such-flag-xyz'],
      ['check', '--no-such-flag-xyz'],
      ['explain', '--no-such-flag-xyz'],
      ['account', '--no-such-flag-xyz'],
      ['amount', '--no-such-flag-xyz'],
      ['standards', '--no-such-flag-xyz'],
      ['dev', '--no-such-flag-xyz'],
      ['tx', '--no-such-flag-xyz'],
      ['settings', '--no-such-flag-xyz']
    ];

    const results = await runPool(invalidFlagTargets, 8, async (argv) => ({
      argv,
      res: await runCliAsync(argv)
    }));

    for (const { argv, res } of results) {
      expect(res.exitCode).not.toBe(0);
      const env = parseErrorEnvelope(res.stdout, `bb ${argv.join(' ')}`);
      expect(env.error.code).toBe('invalid_input');
    }
  }, 30_000);

  it('malformed JSON inputs exit non-zero with structured JSON error envelopes', async () => {
    const [badCheck, badExplain, badToolArgs] = await Promise.all([
      runCliAsync(['check', '-'], '{not-valid-json'),
      runCliAsync(['explain', '-'], '{not-valid-json'),
      runCliAsync(['dev', 'tools', 'call', 'lookup_token_info', '--args', '{not-valid-json'])
    ]);

    for (const [label, res] of [
      ['check -', badCheck],
      ['explain -', badExplain],
      ['dev tools call --args', badToolArgs]
    ] as const) {
      expect(res.exitCode).not.toBe(0);
      parseErrorEnvelope(res.stdout, label);
    }
  }, 20_000);

  it('uses 18-decimal abadge defaults while preserving legacy 9-decimal ubadge read compatibility in offline amount commands', async () => {
    const [toRawBadge, toDisplayAbadge, toDisplayLegacyUbadge] = await Promise.all([
      runCliAsync(['amount', 'to-raw', '1.5', '--denom', 'BADGE']),
      runCliAsync(['amount', 'to-display', '1500000000000000000', '--denom', 'abadge']),
      runCliAsync(['amount', 'to-display', '1500000000', '--denom', 'ubadge'])
    ]);

    expect(toRawBadge.exitCode).toBe(0);
    const rawEnv = JSON.parse(toRawBadge.stdout);
    expect(rawEnv.ok).toBe(true);
    expect(rawEnv.data.denom).toBe('abadge');
    expect(rawEnv.data.raw).toBe('1500000000000000000');
    expect(rawEnv.data.decimals).toBe(18);

    expect(toDisplayAbadge.exitCode).toBe(0);
    const dispAbadgeEnv = JSON.parse(toDisplayAbadge.stdout);
    expect(dispAbadgeEnv.ok).toBe(true);
    expect(dispAbadgeEnv.data.denom).toBe('abadge');
    expect(dispAbadgeEnv.data.display).toBe('1.500000000000000000');
    expect(dispAbadgeEnv.data.decimals).toBe(18);

    expect(toDisplayLegacyUbadge.exitCode).toBe(0);
    const dispUbadgeEnv = JSON.parse(toDisplayLegacyUbadge.stdout);
    expect(dispUbadgeEnv.ok).toBe(true);
    expect(dispUbadgeEnv.data.denom).toBe('ubadge');
    expect(dispUbadgeEnv.data.display).toBe('1.500000000');
    expect(dispUbadgeEnv.data.decimals).toBe(9);
  }, 20_000);
});
