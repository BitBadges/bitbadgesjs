import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';

const entry = path.resolve('dist/cjs/cli/index.js');
const sandbox = mkdtempSync(path.join(tmpdir(), 'bb-agent-contracts-'));
const { callTool } = await import('../dist/esm/builder/tools/registry.js');
const { listStandardBuilders } = await import('../dist/esm/core/builders/input-schemas.js');
const originalNow = Date.now;
const clockFile = path.join(sandbox, 'clock.cjs');
writeFileSync(clockFile, 'Date.now = () => 1893456000000;\n');
Date.now = () => 1893456000000;
let checks = 0;

const CONCURRENCY = Math.max(1, Math.min(4, cpus().length));

async function runPool(tasks: readonly (() => Promise<void>)[], limit = CONCURRENCY): Promise<void> {
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++;
      await tasks[idx]!();
    }
  }
  const workerCount = Math.min(limit, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
}

function runRawCli(args: string[]): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['--require', clockFile, entry, ...args],
      {
        cwd: sandbox,
        env: { PATH: process.env.PATH, HOME: sandbox, NODE_ENV: 'test' },
        encoding: 'utf8',
        timeout: 30_000,
        maxBuffer: 8 * 1024 * 1024
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ status: 0, stdout, stderr });
          return;
        }
        const err = error as NodeJS.ErrnoException & { code?: number | string; killed?: boolean; signal?: string };
        if (typeof err.code === 'number') {
          resolve({ status: err.code, stdout, stderr });
          return;
        }
        reject(error);
      }
    );
  });
}

async function cli(args: string[], expectedStatus = 0) {
  const response = await runRawCli(args);
  assert.equal(response.status, expectedStatus, `${args.slice(0, 3).join(' ')}: ${response.stderr}`);
  const envelope = JSON.parse(response.stdout);
  assert.equal(envelope.ok, expectedStatus === 0);
  checks++;
  return envelope;
}

try {
  let skills: any[] = [];
  let examples: any[] = [];

  const subscription = {
    interval: 'monthly',
    price: 5,
    denom: 'BADGE',
    recipient: 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm',
    uri: 'https://example.com/metadata.json'
  };
  const vaultInput = {
    backingCoin: 'BADGE',
    symbol: 'vBADGE',
    uri: 'https://example.com/metadata.json'
  };
  const claimInput = { claimType: 'open', name: 'Agent example', maxUses: 2 };

  const primaryTasks: Array<() => Promise<void>> = [
    async () => {
      const standards = (await cli(['dev', 'standards'])).data;
      assert.equal(standards.schemaVersion, 1);
      assert.deepEqual((await callTool('get_standards', {})).result, standards);
    },
    ...['subscription', 'payment-request-v2', 'quests', 'vault', 'ibc-token', 'issuer-controlled'].map(
      (id) => async () => {
        const detail = (await cli(['dev', 'standards', id])).data;
        assert.deepEqual((await callTool('get_standards', { id })).result, detail);
        assert.equal(detail.standards[0].eligibility, 'not-evaluated');
      }
    ),
    async () => {
      assert.equal((await cli(['dev', 'standards', 'unknown_standard'], 1)).error.code, 'invalid_input');
    },
    async () => {
      const capabilities = (await cli(['dev', 'capabilities'])).data;
      assert.equal(capabilities.schemaVersion, 1);
      assert.deepEqual((await callTool('get_capabilities', {})).result, capabilities);
    },
    async () => {
      const claimCapability = (await cli(['dev', 'capabilities', 'build_claim'])).data;
      assert.deepEqual((await callTool('get_capabilities', { id: 'build_claim' })).result, claimCapability);
      assert.ok(claimCapability.capabilities[0].inputSchema);
    },
    async () => {
      assert.equal((await cli(['dev', 'capabilities', 'unknown_operation'], 1)).error.code, 'invalid_input');
    },
    ...listStandardBuilders().flatMap(({ id, example }) => {
      const name = `build_${id.replace(/-/g, '_')}`;
      const tasks: Array<() => Promise<void>> = [
        async () => {
          const result = await callTool(name, example);
          assert.ok(!result.isError, `${name}: ${result.text}`);
          const viaTool = await cli(['dev', 'tools', 'call', name, '--args', JSON.stringify(example)]);
          assert.deepEqual(viaTool.data, result.result, `${id} tool CLI/MCP proposal parity`);
        }
      ];
      if (id !== 'quests') {
        tasks.push(async () => {
          const result = await callTool(name, example);
          assert.ok(!result.isError, `${name}: ${result.text}`);
          const native = await cli(['build', id, '--json', JSON.stringify(example), '--json-only']);
          assert.deepEqual(native.data, result.result, `${id} CLI/MCP proposal parity`);
        });
      }
      return tasks;
    }),
    ...[
      ['build', 'subscription'],
      ['build', 'subscription', '--json', '{broken'],
      ['build', 'subscription', '--not-a-real-option'],
      ['not-a-real-command']
    ].map((args) => async () => {
      const failure = await cli(args, 1);
      assert.equal(failure.data, null);
      assert.ok(failure.error.code);
      assert.ok(failure.error.message);
    }),
    async () => {
      skills = (await cli(['dev', 'skills'])).data;
      assert.ok(skills.length > 0);
      const mcpSkills = await callTool('list_skills', {});
      assert.deepEqual(mcpSkills.result, skills);
    },
    async () => {
      const claim = await cli(['dev', 'tools', 'call', 'build_claim', '--args', JSON.stringify(claimInput)]);
      assert.ok(claim.ok);
      const invalidClaim = await callTool('build_claim', { ...claimInput, claimType: 'unsupported' });
      assert.equal(invalidClaim.isError, true);
    },
    async () => {
      assert.equal((await cli(['dev', 'skills', 'not-a-real-skill'], 1)).error.code, 'invalid_input');
    },
    async () => {
      examples = (await cli(['build', 'payment-request-v2', '--list-examples'])).data.examples;
      assert.ok(Array.isArray(examples) && examples.length > 0);
    },
    ...[
      ['build', 'subscription'],
      ['subscriptions', 'build']
    ].map((command) => async () => {
      const proposal = await cli([...command, '--json', JSON.stringify(subscription), '--json-only']);
      assert.equal(proposal.data.typeUrl, '/tokenization.MsgCreateCollection');
      assert.ok(proposal.data.value.collectionApprovals.length > 0);
    }),
    async () => {
      const [vaultDirect, vaultAlias] = await Promise.all([
        cli(['build', 'vault', '--json', JSON.stringify(vaultInput), '--json-only']),
        cli(['vault', 'build', '--json', JSON.stringify(vaultInput), '--json-only'])
      ]);
      assert.deepEqual(vaultAlias.data, vaultDirect.data);
    },
    ...['vault', 'ibc-token', 'issuer-controlled'].map((group) => async () => {
      const response = await runRawCli([group, '--help-json']);
      assert.equal(response.status, 0, `${group} --help-json: ${response.stderr}`);
      const tree = JSON.parse(response.stdout);
      assert.equal(tree.path, group);
      assert.equal(tree.commands[0].name, group);
      assert.ok(tree.commands[0].subcommands.length >= 4);
      checks++;
    })
  ];

  await runPool(primaryTasks);

  const secondaryTasks: Array<() => Promise<void>> = [
    ...skills.map((skill) => async () => {
      const installed = (await cli(['dev', 'skills', skill.id])).data;
      const mcp = await callTool('get_skill_instructions', { skillId: skill.id });
      assert.ok(!mcp.isError);
      assert.deepEqual(installed, mcp.result);
    }),
    ...examples.map((example) => async () => {
      const input = (await cli(['build', 'payment-request-v2', '--example', example.id])).data;
      const proposal = await cli(['build', 'payment-request-v2', '--json', JSON.stringify(input), '--json-only']);
      assert.equal(proposal.data.typeUrl, '/tokenization.MsgCreateCollection');
      assert.ok(proposal.data.value.collectionApprovals.length > 0);
      const mcp = await callTool('build_payment_request_v2', input);
      assert.ok(!mcp.isError);
      assert.deepEqual(proposal.data.value.collectionApprovals, mcp.result.value.collectionApprovals);
      const unsupported = await callTool('build_payment_request_v2', { ...input, refunds: true });
      assert.equal(unsupported.isError, true);
    })
  ];

  await runPool(secondaryTasks);

  console.log(
    `Agent artifact contracts passed: ${checks} CLI invocations, ${skills.length} skills, ${examples.length} payment examples. No signing or broadcast.`
  );
} finally {
  Date.now = originalNow;
  rmSync(sandbox, { recursive: true, force: true });
}
