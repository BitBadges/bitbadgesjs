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
import { spawn, spawnSync } from 'node:child_process';

const cliTs = path.resolve(__dirname, '../index.ts');
const TEST_CREATOR = 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm';

function runCliAsync(args: string[], stdin?: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-check-quests-test-'));
  return new Promise((resolve, reject) => {
    const child = spawn('bun', [cliTs, ...args], {
      env: {
        PATH: process.env.PATH,
        HOME: home,
        BITBADGES_CONFIG_DIR: home,
        BB_QUIET: '1'
      }
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 20_000);
    child.stdout.on('data', (c) => (stdout += String(c)));
    child.stderr.on('data', (c) => (stderr += String(c)));
    child.on('error', (err) => {
      clearTimeout(timer);
      fs.rmSync(home, { recursive: true, force: true });
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      fs.rmSync(home, { recursive: true, force: true });
      resolve({ status: code, stdout, stderr });
    });
    if (stdin !== undefined) {
      child.stdin.end(stdin);
    } else {
      child.stdin.end();
    }
  });
}

async function runPool<T, R>(items: readonly T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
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

describe('bb build product-catalog and bb build vault pass bb check out of the box (BB-516)', () => {
  it('bb build product-catalog passes full bb check with zero critical findings', () => {
    const built = runCli([
      'build',
      'product-catalog',
      '--creator',
      TEST_CREATOR,
      '--store-address',
      TEST_CREATOR,
      '--products',
      JSON.stringify([
        {
          name: 'Widget',
          price: 1,
          denom: 'BADGE',
          image: 'https://bitbadges.io/favicon.ico',
          description: 'Test'
        }
      ]),
      '--name',
      'QA Catalog',
      '--image',
      'https://bitbadges.io/favicon.ico',
      '--description',
      'QA'
    ]);
    expect(built.status).toBe(0);
    const buildEnvelope = JSON.parse(built.stdout);
    expect(buildEnvelope.ok).toBe(true);
    expect(buildEnvelope.data.value.invariants.noForcefulPostMintTransfers).toBe(true);

    const checked = runCli(['check', '-'], JSON.stringify(buildEnvelope.data));
    expect(checked.status).toBe(0);
    const checkEnvelope = JSON.parse(checked.stdout);
    expect(checkEnvelope.ok).toBe(true);
    expect(checkEnvelope.data.validate.valid).toBe(true);
    expect(checkEnvelope.data.review.summary.critical).toBe(0);
  });

  it('bb build vault (default, without --emergency-recovery) passes full bb check with zero critical findings', () => {
    const built = runCli([
      'build',
      'vault',
      '--creator',
      TEST_CREATOR,
      '--backing-coin',
      'BADGE',
      '--symbol',
      'vBADGE',
      '--name',
      'QA Vault',
      '--image',
      'https://bitbadges.io/favicon.ico',
      '--description',
      'QA'
    ]);
    expect(built.status).toBe(0);
    const buildEnvelope = JSON.parse(built.stdout);
    expect(buildEnvelope.ok).toBe(true);
    expect(buildEnvelope.data.value.invariants.noForcefulPostMintTransfers).toBe(true);

    const checked = runCli(['check', '-'], JSON.stringify(buildEnvelope.data));
    expect(checked.status).toBe(0);
    const checkEnvelope = JSON.parse(checked.stdout);
    expect(checkEnvelope.ok).toBe(true);
    expect(checkEnvelope.data.validate.valid).toBe(true);
    expect(checkEnvelope.data.review.summary.critical).toBe(0);
  });

  it('bb build vault --emergency-recovery leaves noForcefulPostMintTransfers false so emergency migration does not mismatch', () => {
    const built = runCli([
      'build',
      'vault',
      '--creator',
      TEST_CREATOR,
      '--backing-coin',
      'BADGE',
      '--symbol',
      'vBADGE',
      '--emergency-recovery',
      TEST_CREATOR,
      '--name',
      'QA Recovery Vault',
      '--image',
      'https://bitbadges.io/favicon.ico',
      '--description',
      'QA'
    ]);
    expect(built.status).toBe(0);
    const buildEnvelope = JSON.parse(built.stdout);
    expect(buildEnvelope.ok).toBe(true);
    expect(buildEnvelope.data.value.invariants.noForcefulPostMintTransfers).toBe(false);

    const checked = runCli(['check', '--depth', 'review', '-'], JSON.stringify(buildEnvelope.data));
    const checkEnvelope = JSON.parse(checked.stdout);
    const review = checkEnvelope.ok ? checkEnvelope.data : checkEnvelope.error?.details?.review;
    expect(review).toBeDefined();
    expect(Array.isArray(review.findings)).toBe(true);
    const codes = review.findings.map((f: any) => f.code);
    expect(codes).toContain('review.ux.forceful_transfers_allowed');
    expect(codes).not.toContain('review.ux.forceful_override_mismatch');
    expect(codes).not.toContain('review.ux.forceful_transfers_not_locked');
  });
});

describe('bb dev tools call build_address_list requires creator/manager (BB-454)', () => {
  it('fails fast when neither creator nor manager is provided', () => {
    const built = runCli([
      'dev',
      'tools',
      'call',
      'build_address_list',
      '--args',
      JSON.stringify({ uri: 'https://bitbadges.io/favicon.ico' })
    ]);
    expect(built.status).not.toBe(0);
    const combined = `${built.stdout}\n${built.stderr}`;
    expect(combined).toMatch(/creator|manager/i);
    expect(combined).toMatch(/initiatedByListId/i);
  });

  it('passes bb check --depth structural when creator is provided', () => {
    const built = runCli([
      'dev',
      'tools',
      'call',
      'build_address_list',
      '--args',
      JSON.stringify({ uri: 'https://bitbadges.io/favicon.ico', creator: TEST_CREATOR })
    ]);
    expect(built.status).toBe(0);
    const buildEnvelope = JSON.parse(built.stdout);
    expect(buildEnvelope.ok).toBe(true);
    expect(buildEnvelope.data.value.creator).toBe(TEST_CREATOR);
    for (const approval of buildEnvelope.data.value.collectionApprovals) {
      expect(approval.initiatedByListId).toBe(TEST_CREATOR);
    }

    const checked = runCli(['check', '--depth', 'structural', '-'], JSON.stringify(buildEnvelope.data));
    expect(checked.status).toBe(0);
    const checkEnvelope = JSON.parse(checked.stdout);
    expect(checkEnvelope.ok).toBe(true);
    expect(checkEnvelope.data.valid).toBe(true);
  });
});

describe('every stock bb build collection template passes full bb check (BB-555)', () => {
  const OTHER_ADDR_1 = 'bb1kjdjstflxpueykn92m2lfa9ap8wlp5rx805spc';
  const OTHER_ADDR_2 = 'bb1zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zql3w7';
  const META_FLAGS = [
    '--name',
    'QA',
    '--description',
    'qa',
    '--image',
    'https://bitbadges.io/images/bitbadgeslogo.png',
    '--creator',
    TEST_CREATOR
  ];

  const stockCollectionTemplates: Array<{ name: string; args: string[] }> = [
    {
      name: 'address-list',
      args: ['build', 'address-list', ...META_FLAGS, '--json-only']
    },
    {
      name: 'custom-2fa',
      args: ['build', 'custom-2fa', ...META_FLAGS, '--json-only']
    },
    {
      name: 'custom-2fa (--burnable --transferable)',
      args: ['build', 'custom-2fa', '--burnable', '--transferable', ...META_FLAGS, '--json-only']
    },
    {
      name: 'vault',
      args: ['build', 'vault', '--backing-coin', 'BADGE', '--symbol', 'vBADGE', ...META_FLAGS, '--json-only']
    },
    {
      name: 'subscription',
      args: [
        'build',
        'subscription',
        '--interval',
        'monthly',
        '--price',
        '1',
        '--denom',
        'BADGE',
        '--recipient',
        TEST_CREATOR,
        ...META_FLAGS,
        '--json-only'
      ]
    },
    {
      name: 'bounty',
      args: [
        'build',
        'bounty',
        '--amount',
        '1',
        '--denom',
        'BADGE',
        '--verifier',
        TEST_CREATOR,
        '--recipient',
        OTHER_ADDR_1,
        '--submitter',
        OTHER_ADDR_2,
        '--expiration',
        '7d',
        ...META_FLAGS,
        '--json-only'
      ]
    },
    {
      name: 'payment-request',
      args: [
        'build',
        'payment-request',
        '--amount',
        '1',
        '--denom',
        'BADGE',
        '--payer',
        OTHER_ADDR_1,
        '--recipient',
        TEST_CREATOR,
        '--expiration',
        '7d',
        ...META_FLAGS,
        '--json-only'
      ]
    },
    {
      name: 'payment-request-v2',
      args: [
        'build',
        'payment-request-v2',
        '--json',
        JSON.stringify({
          version: 2,
          kind: 'invoice',
          obligations: [
            {
              id: 'inv-1',
              payer: { kind: 'addresses', addresses: [OTHER_ADDR_1] },
              payouts: [{ recipient: TEST_CREATOR, denom: 'ubadge', amount: '1000000' }],
              startTime: '1',
              endTime: '9999999999999'
            }
          ]
        }),
        ...META_FLAGS,
        '--json-only'
      ]
    },
    {
      name: 'crowdfund',
      args: [
        'build',
        'crowdfund',
        '--goal',
        '10',
        '--denom',
        'BADGE',
        '--crowdfunder',
        TEST_CREATOR,
        '--deadline',
        '7d',
        ...META_FLAGS,
        '--json-only'
      ]
    },
    {
      name: 'auction',
      args: [
        'build',
        'auction',
        '--seller',
        TEST_CREATOR,
        '--bid-deadline',
        '24h',
        '--accept-window',
        '24h',
        ...META_FLAGS,
        '--json-only'
      ]
    },
    {
      name: 'product-catalog',
      args: [
        'build',
        'product-catalog',
        '--store-address',
        TEST_CREATOR,
        '--products',
        JSON.stringify([
          {
            name: 'Widget',
            price: 1,
            denom: 'BADGE',
            image: 'https://bitbadges.io/images/bitbadgeslogo.png',
            description: 'Test'
          }
        ]),
        ...META_FLAGS,
        '--json-only'
      ]
    },
    {
      name: 'prediction-market',
      args: ['build', 'prediction-market', '--verifier', TEST_CREATOR, '--denom', 'BADGE', ...META_FLAGS, '--json-only']
    },
    {
      name: 'smart-token',
      args: ['build', 'smart-token', '--backing-coin', 'BADGE', '--symbol', 'sBADGE', ...META_FLAGS, '--json-only']
    },
    {
      name: 'spendable-credit',
      args: [
        'build',
        'spendable-credit',
        '--payment-denom',
        'BADGE',
        '--provider',
        TEST_CREATOR,
        '--service-id',
        'svc1',
        '--price-per-pack',
        '1000000',
        '--credits-per-pack',
        '10',
        ...META_FLAGS,
        '--json-only'
      ]
    },
    {
      name: 'credit-token',
      args: [
        'build',
        'credit-token',
        '--payment-denom',
        'BADGE',
        '--recipient',
        TEST_CREATOR,
        ...META_FLAGS,
        '--json-only'
      ]
    }
  ];

  const templateResults = new Map<
    string,
    {
      built: { status: number | null; stdout: string; stderr: string };
      checked: { status: number | null; stdout: string; stderr: string } | null;
    }
  >();

  beforeAll(async () => {
    await runPool(stockCollectionTemplates, 6, async ({ name, args }) => {
      const built = await runCliAsync(args);
      let checked: { status: number | null; stdout: string; stderr: string } | null = null;
      if (built.status === 0) {
        const buildEnvelope = JSON.parse(built.stdout);
        checked = await runCliAsync(['check', '-'], JSON.stringify(buildEnvelope.data));
      }
      templateResults.set(name, { built, checked });
    });
  }, 60_000);

  it.each(stockCollectionTemplates)('bb build $name passes full bb check (exit 0, 0 critical)', ({ name }) => {
    const res = templateResults.get(name)!;
    expect(res.built.status).toBe(0);
    const buildEnvelope = JSON.parse(res.built.stdout);
    expect(buildEnvelope.ok).toBe(true);

    expect(res.checked).not.toBeNull();
    expect(res.checked!.status).toBe(0);
    const checkEnvelope = JSON.parse(res.checked!.stdout);
    expect(checkEnvelope.ok).toBe(true);
    expect(checkEnvelope.data.validate.valid).toBe(true);
    expect(checkEnvelope.data.review.summary.critical).toBe(0);
  });

  it('address-list surfaces manager add/remove trust assumptions as warnings, not criticals', () => {
    const res = templateResults.get('address-list')!;
    expect(res.built.status).toBe(0);
    expect(res.checked!.status).toBe(0);
    const findings = JSON.parse(res.checked!.stdout).data.review.findings as Array<{ code: string; severity: string }>;
    expect(findings.find((f) => f.code === 'review.audit.supply.mint_approval_manager_add_has_no_supply_limits')?.severity).toBe(
      'warning'
    );
    expect(findings.find((f) => f.code === 'review.ux.forceful_transfers_allowed')?.severity).toBe('warning');
  });
});
