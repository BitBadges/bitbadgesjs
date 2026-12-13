/**
 * Regression tests for `bb dev tools call build_quests` + `bb check` parity (BB-460).
 *
 * Ensures:
 *  1. `build_quests` emits a non-empty SHA-256 Merkle root from `claimCodes` or
 *     `merkleRoot`, and `bb check --depth structural` passes it.
 *  2. `build_quests` fails fast with a clear input-validation error when neither
 *     `claimCodes` nor `merkleRoot` is supplied.
 *  3. `bb check --depth structural` flags an empty `merkleChallenges[0].root`
 *     to match bitbadgeschain CheckTx (code 1527).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';

const cliTs = path.resolve(__dirname, '../index.ts');
const TEST_CREATOR = 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm';

function runCli(args: string[], stdin?: string) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-check-quests-test-'));
  try {
    return spawnSync('bun', [cliTs, ...args], {
      encoding: 'utf-8',
      timeout: 20_000,
      input: stdin,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        BITBADGES_CONFIG_DIR: home,
        BB_QUIET: '1'
      }
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

describe('bb build_quests + bb check merkle challenge root parity (BB-460)', () => {
  it('builds quests from claimCodes with a non-empty root that passes bb check --depth structural', () => {
    const built = runCli([
      'dev',
      'tools',
      'call',
      'build_quests',
      '--args',
      JSON.stringify({
        reward: 1,
        denom: 'BADGE',
        maxClaims: 2,
        claimCodes: ['quest-code-1', 'quest-code-2'],
        uri: 'https://example.com/quest.json'
      })
    ]);
    expect(built.status).toBe(0);
    const buildEnvelope = JSON.parse(built.stdout);
    expect(buildEnvelope.ok).toBe(true);

    const questApproval = buildEnvelope.data.value.collectionApprovals.find(
      (a: any) => a.approvalId === 'quests-approval'
    );
    expect(questApproval.approvalCriteria.merkleChallenges).toHaveLength(1);
    expect(questApproval.approvalCriteria.merkleChallenges[0].root).toMatch(/^[0-9a-f]{64}$/);
    expect(questApproval.approvalCriteria.merkleChallenges[0].expectedProofLength).toBe('1');

    const msg = buildEnvelope.data;
    msg.value.creator = TEST_CREATOR;
    const checked = runCli(['check', '--depth', 'structural', '-'], JSON.stringify(msg));
    expect(checked.status).toBe(0);
    const checkEnvelope = JSON.parse(checked.stdout);
    expect(checkEnvelope.ok).toBe(true);
    expect(checkEnvelope.data.valid).toBe(true);
    expect(checkEnvelope.data.issues.filter((i: any) => i.severity === 'error')).toHaveLength(0);
  });

  it('fails fast when build_quests is called without claimCodes or merkleRoot', () => {
    const built = runCli([
      'dev',
      'tools',
      'call',
      'build_quests',
      '--args',
      JSON.stringify({
        reward: 1,
        denom: 'BADGE',
        maxClaims: 2,
        uri: 'https://example.com/quest.json'
      })
    ]);
    expect(built.status).not.toBe(0);
    const combined = `${built.stdout}\n${built.stderr}`;
    expect(combined).toMatch(/merkleRoot|claimCodes/i);
    expect(combined).toMatch(/empty root|1527|required/i);
  });

  it('flags empty merkleChallenges[0].root in bb check --depth structural (CheckTx code 1527 parity)', () => {
    const built = runCli([
      'dev',
      'tools',
      'call',
      'build_quests',
      '--args',
      JSON.stringify({
        reward: 1,
        denom: 'BADGE',
        maxClaims: 2,
        merkleRoot: 'ab'.repeat(32),
        expectedProofLength: 2,
        uri: 'https://example.com/quest.json'
      })
    ]);
    expect(built.status).toBe(0);
    const msg = JSON.parse(built.stdout).data;
    msg.value.creator = TEST_CREATOR;

    // Passes before corrupting the root
    const clean = runCli(['check', '--depth', 'structural', '-'], JSON.stringify(msg));
    expect(clean.status).toBe(0);
    expect(JSON.parse(clean.stdout).data.valid).toBe(true);

    // Inject the empty root that bitbadgeschain CheckTx rejects with code 1527
    msg.value.collectionApprovals[0].approvalCriteria.merkleChallenges[0].root = '';
    msg.value.collectionApprovals[0].approvalCriteria.merkleChallenges[0].expectedProofLength = '0';

    const checked = runCli(['check', '--depth', 'structural', '-'], JSON.stringify(msg));
    expect(checked.status).toBe(1);
    const checkEnvelope = JSON.parse(checked.stdout);
    expect(checkEnvelope.data.valid).toBe(false);
    const errors = checkEnvelope.data.issues.filter((i: any) => i.severity === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].path).toMatch(/\.merkleChallenges\[0\]\.root$/);
    expect(errors[0].message).toMatch(/empty root/i);
  });
});
