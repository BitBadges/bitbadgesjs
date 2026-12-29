/**
 * MCP server boot is model-agnostic.
 *
 * Regression guard for backlog #0367 — confirms `createServer()` and the
 * tool registry work without any LLM-provider env vars present. The
 * optional `BitBadgesBuilderAgent` self-driving loop (separate code path)
 * is the only consumer of `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` etc.;
 * the MCP transport itself must not reach for them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createServer,
  getServerInstructions,
  getBuilderPackageVersion,
  LOCAL_ONLY_MCP_TOOLS,
  inferToolAnnotations,
  getWorkflowPrompts
} from './server.js';
import {
  DEFAULT_BUILDER_TOOLSETS,
  handleBuilderCliArgs,
  resolveBuilderToolsets,
  validateBuilderToolsets
} from './index.js';
import {
  CORE_TOOL_NAMES,
  listTools,
  callTool,
  toolRegistry,
  getToolToolsets,
  MCP_TOOLSET_NAMES,
  isToolRemoteSafe
} from './tools/registry.js';

const MODEL_ENV_VARS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_OAUTH_TOKEN',
  'OPENAI_API_KEY'
];

describe('MCP server boot is model-agnostic', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of MODEL_ENV_VARS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of MODEL_ENV_VARS) {
      const val = saved[key];
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  it('createServer() does not throw without any LLM env var', () => {
    expect(() => createServer()).not.toThrow();
  });

  it('listTools() returns the full registry without LLM env vars', () => {
    const tools = listTools();
    // Sanity floor — registry has 50+ tools today; if it ever drops below
    // 40, something likely broke at module load.
    expect(tools.length).toBeGreaterThan(40);
    expect(tools.length).toBe(Object.keys(toolRegistry).length);
    // Every tool must have a name + description + inputSchema.type=object.
    for (const tool of tools) {
      expect(typeof tool.name).toBe('string');
      expect(tool.name.length).toBeGreaterThan(0);
      expect(typeof tool.description).toBe('string');
      expect(tool.inputSchema?.type).toBe('object');
    }
  });

  it('callTool dispatches a deterministic util tool without LLM env vars', async () => {
    // get_current_timestamp is a pure utility — no API, no LLM, no signing.
    // It's the cleanest way to confirm the dispatch path works end-to-end
    // when the process truly has no model credentials of any kind.
    const result = await callTool('get_current_timestamp', {});
    expect(result.isError).toBeFalsy();
    expect(typeof result.text).toBe('string');
    expect(result.text.length).toBeGreaterThan(0);
  });
});

describe('MCP server instructions', () => {
  // MCP clients inject `instructions` into the model's context on initialize.
  // Shipping none meant a cold agent saw 53 tool names, 11 resource URIs, and
  // no statement of the build order, the stateful session, or the fact that
  // the agent never signs. All of that steering existed only in the
  // programmatic agent's prompt, which the MCP surface never reads.
  it('ships instructions that name the happy path and the handoff', () => {
    const instructions = getServerInstructions();
    expect(instructions.length).toBeGreaterThan(400);
    for (const anchor of [
      'get_skill_instructions',
      'validate_transaction',
      'review_collection',
      'get_review_url',
      'reset_session',
      'bitbadges://master-prompt'
    ]) {
      expect(instructions).toContain(anchor);
    }
  });

  it('names only tools that actually exist', () => {
    const instructions = getServerInstructions();
    const named = instructions.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g) ?? [];
    const toolLike = named.filter((n) => n in toolRegistry || /^(set|add|get|remove|list|validate|review|simulate|generate|reset|query|build|explain|search|lookup|verify|flag|analyze|compile|diff|decompile|convert|fetch|request|describe|run|diagnose|signing|environment|lifecycle|standard)_/.test(n));
    for (const name of new Set(toolLike)) {
      expect(Object.keys(toolRegistry)).toContain(name);
    }
  });

  it('matches active tools/list across every toolset and mode without steering to unavailable tools', () => {
    const extractMentionedTools = (instructions: string): string[] => {
      const snakeNamed = instructions.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g) ?? [];
      const found = new Set<string>(
        snakeNamed.filter(
          (n) =>
            n in toolRegistry ||
            /^(set|add|get|remove|list|validate|review|simulate|generate|reset|query|build|explain|search|lookup|verify|flag|analyze|compile|diff|decompile|convert|fetch|request|describe|run|diagnose|signing|environment|lifecycle|standard)_/.test(
              n
            )
        )
      );
      if (/\bsearch\b/.test(instructions)) {
        found.add('search');
      }
      return [...found];
    };

    const saved = process.env.BITBADGES_MCP_TOOLSETS;
    try {
      delete process.env.BITBADGES_MCP_TOOLSETS;

      for (const mode of ['local', 'remote'] as const) {
        for (const ts of [...MCP_TOOLSET_NAMES, 'all', '*']) {
          const activeNames = new Set(
            listTools(ts)
              .filter((t) => mode === 'local' || isToolRemoteSafe(t.name))
              .map((t) => t.name)
          );
          const instructions = getServerInstructions(mode, ts);
          const mentioned = extractMentionedTools(instructions);
          for (const toolName of mentioned) {
            expect(activeNames.has(toolName)).toBe(true);
          }
          if (mode === 'remote') {
            expect(instructions).toContain('REMOTE HTTP MODE');
            expect(instructions).not.toContain('reset_session');
            expect(instructions).not.toContain('get_transaction');
          }
        }
      }

      // Default core instructions steer to compile_spec workflow and omit non-core tools
      const coreInstructions = getServerInstructions('local', 'core');
      expect(coreInstructions).toContain('compile_spec');
      expect(coreInstructions).toContain('validate_transaction');
      expect(coreInstructions).toContain('review_collection');
      expect(coreInstructions).toContain('get_review_url');
      for (const absent of [
        'list_skills',
        'get_skill_instructions',
        'build_payment_request_v2',
        'reset_session',
        'get_transaction'
      ]) {
        expect(coreInstructions).not.toContain(absent);
      }
    } finally {
      if (saved === undefined) delete process.env.BITBADGES_MCP_TOOLSETS;
      else process.env.BITBADGES_MCP_TOOLSETS = saved;
    }
  });
});

describe('MCP server ergonomics (BB-313)', () => {
  const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { version: string };

  it('reads server version from package.json instead of hardcoded 1.0.0', () => {
    expect(getBuilderPackageVersion()).toBe(pkg.version);
    expect(getBuilderPackageVersion()).not.toBe('1.0.0');
  });

  it('handles --version / -v and --help / -h before starting stdio transport', () => {
    expect(handleBuilderCliArgs(['--version'])).toEqual({ exit: true, stdout: `${pkg.version}\n` });
    expect(handleBuilderCliArgs(['-v'])).toEqual({ exit: true, stdout: `${pkg.version}\n` });
    const help = handleBuilderCliArgs(['--help']);
    expect(help.exit).toBe(true);
    expect(help.stdout).toContain('bitbadges-builder');
    expect(help.stdout).toContain('--toolsets <list>');
    expect(help.stdout).toContain('BITBADGES_MCP_TOOLSETS');
    expect(help.stdout).toContain('default: core');
    expect(help.stdout).toContain('"all"');
    expect(handleBuilderCliArgs(['-h']).exit).toBe(true);
    expect(handleBuilderCliArgs([])).toEqual({ exit: false });
    expect(handleBuilderCliArgs(['--toolsets', 'all'])).toEqual({ exit: false, toolsets: 'all' });
    expect(handleBuilderCliArgs(['--toolsets', '*'])).toEqual({ exit: false, toolsets: '*' });
    expect(handleBuilderCliArgs(['--toolsets', 'CORE'])).toEqual({ exit: false, toolsets: 'core' });
    expect(handleBuilderCliArgs(['--toolsets=query,validate'])).toEqual({ exit: false, toolsets: 'query,validate' });
    expect(handleBuilderCliArgs(['--toolsets', 'query, validate'])).toEqual({ exit: false, toolsets: 'query,validate' });
    expect(handleBuilderCliArgs(['--toolsets'])).toMatchObject({ exit: true, exitCode: 1 });
    expect(handleBuilderCliArgs(['--toolsets='])).toMatchObject({ exit: true, exitCode: 1 });
    expect(handleBuilderCliArgs(['--toolsets=   '])).toMatchObject({ exit: true, exitCode: 1 });
    expect(handleBuilderCliArgs(['--toolsets', '   '])).toMatchObject({ exit: true, exitCode: 1 });
    expect(handleBuilderCliArgs(['--toolsets', '--other'])).toMatchObject({ exit: true, exitCode: 1 });

    // Unknown flags and positional args exit 1 with diagnostic
    const unknownFlag = handleBuilderCliArgs(['--toolset', 'all']);
    expect(unknownFlag).toMatchObject({ exit: true, exitCode: 1 });
    expect(unknownFlag.stderr).toContain('Unknown argument: --toolset');
    const unknownPos = handleBuilderCliArgs(['unexpected']);
    expect(unknownPos).toMatchObject({ exit: true, exitCode: 1 });
    expect(unknownPos.stderr).toContain('Unknown argument: unexpected');

    // Unknown toolset names exit 1 with diagnostic
    const badName = handleBuilderCliArgs(['--toolsets', 'queries']);
    expect(badName).toMatchObject({ exit: true, exitCode: 1 });
    expect(badName.stderr).toContain('Invalid --toolsets value "queries"');
    expect(badName.stderr).toContain('core');
    const badMixed = handleBuilderCliArgs(['--toolsets=query,bogus']);
    expect(badMixed).toMatchObject({ exit: true, exitCode: 1 });
    expect(badMixed.stderr).toContain('Invalid --toolsets value "query,bogus"');
    const badDashVal = handleBuilderCliArgs(['--toolsets=-v']);
    expect(badDashVal).toMatchObject({ exit: true, exitCode: 1 });
    expect(badDashVal.stderr).toContain('Invalid --toolsets value "-v"');

    // Comma-only values exit 1 instead of bypassing core default
    const commaEq = handleBuilderCliArgs(['--toolsets=,']);
    expect(commaEq).toMatchObject({ exit: true, exitCode: 1 });
    expect(commaEq.stderr).toContain('Invalid --toolsets value');
    const commaSpaced = handleBuilderCliArgs(['--toolsets', ' , , ']);
    expect(commaSpaced).toMatchObject({ exit: true, exitCode: 1 });
    expect(commaSpaced.stderr).toContain('Invalid --toolsets value');

    expect(validateBuilderToolsets('core,query')).toEqual({ valid: true, normalized: 'core,query' });
    expect(validateBuilderToolsets(',,,')).toEqual({ valid: false, invalid: [] });
    expect(validateBuilderToolsets('queries')).toEqual({ valid: false, invalid: ['queries'] });

    const entry = join(__dirname, 'index.ts');
    const verRun = spawnSync('bun', [entry, '--version'], { encoding: 'utf-8', timeout: 10_000 });
    expect(verRun.status).toBe(0);
    expect(verRun.stdout.trim()).toBe(pkg.version);

    const helpRun = spawnSync('bun', [entry, '--help'], { encoding: 'utf-8', timeout: 10_000 });
    expect(helpRun.status).toBe(0);
    expect(helpRun.stdout).toContain('BITBADGES_MCP_TOOLSETS');
    expect(helpRun.stdout).toContain('--toolsets <list>');
    expect(helpRun.stdout).toContain('default: core');
    expect(helpRun.stdout).toContain('"all"');

    const badFlagRun = spawnSync('bun', [entry, '--toolset', 'all'], { encoding: 'utf-8', timeout: 10_000 });
    expect(badFlagRun.status).toBe(1);
    expect(badFlagRun.stderr).toContain('Unknown argument: --toolset');

    const badToolsetRun = spawnSync('bun', [entry, '--toolsets', 'queries'], { encoding: 'utf-8', timeout: 10_000 });
    expect(badToolsetRun.status).toBe(1);
    expect(badToolsetRun.stderr).toContain('Invalid --toolsets value "queries"');

    const commaRun = spawnSync('bun', [entry, '--toolsets=,'], { encoding: 'utf-8', timeout: 10_000 });
    expect(commaRun.status).toBe(1);
    expect(commaRun.stderr).toContain('Invalid --toolsets value');

    const badEnvRun = spawnSync('bun', [entry], {
      encoding: 'utf-8',
      timeout: 10_000,
      env: { ...process.env, BITBADGES_MCP_TOOLSETS: 'queries' }
    });
    expect(badEnvRun.status).toBe(1);
    expect(badEnvRun.stderr).toContain('Invalid BITBADGES_MCP_TOOLSETS value "queries"');
  });

  it('validate_address returns isError: false for invalid addresses', async () => {
    const res = await callTool('validate_address', { address: 'garbage' });
    expect(res.isError).toBe(false);
    expect(res.result.valid).toBe(false);
  });

  it('diagnose_error returns isError: false when no pattern matches', async () => {
    const res = await callTool('diagnose_error', { error: 'xyzzy totally unrelated gibberish 98765' });
    expect(res.isError).toBe(false);
    expect(res.result.diagnosis).toBeNull();
  });

  it('filters tools/list via BITBADGES_MCP_TOOLSETS and assigns every tool to at least one toolset', () => {
    for (const name of Object.keys(toolRegistry)) {
      expect(getToolToolsets(name).length).toBeGreaterThan(0);
    }
    expect(MCP_TOOLSET_NAMES).toEqual(expect.arrayContaining(['build', 'query', 'standards', 'validate', 'docs']));

    const saved = process.env.BITBADGES_MCP_TOOLSETS;
    try {
      delete process.env.BITBADGES_MCP_TOOLSETS;
      const all = listTools();
      expect(all.length).toBe(Object.keys(toolRegistry).length);

      process.env.BITBADGES_MCP_TOOLSETS = 'docs';
      const docsOnly = listTools();
      expect(docsOnly.length).toBeGreaterThan(0);
      expect(docsOnly.length).toBeLessThan(all.length);
      expect(docsOnly.map((t) => t.name)).toContain('list_skills');
      expect(docsOnly.map((t) => t.name)).not.toContain('query_collection');

      process.env.BITBADGES_MCP_TOOLSETS = 'query,validate';
      const queryAndValidate = listTools();
      expect(queryAndValidate.map((t) => t.name)).toContain('query_collection');
      expect(queryAndValidate.map((t) => t.name)).toContain('validate_transaction');
      expect(queryAndValidate.map((t) => t.name)).not.toContain('set_standards');

      // Lean `core` toolset (BB-405) returns ~16 high-leverage tools, all remoteSafe
      process.env.BITBADGES_MCP_TOOLSETS = 'core';
      const coreTools = listTools();
      expect(MCP_TOOLSET_NAMES).toContain('core');
      expect(coreTools.length).toBe(CORE_TOOL_NAMES.size);
      expect(coreTools.length).toBeGreaterThanOrEqual(14);
      expect(coreTools.length).toBeLessThanOrEqual(16);
      expect(coreTools.length).toBeLessThan(all.length);
      for (const name of CORE_TOOL_NAMES) {
        expect(name in toolRegistry).toBe(true);
        expect(isToolRemoteSafe(name)).toBe(true);
        expect(getToolToolsets(name)).toContain('core');
      }
      expect(coreTools.map((t) => t.name)).toEqual(
        expect.arrayContaining([
          'compile_spec',
          'diff_compile_spec',
          'explain_collection',
          'review_collection',
          'simulate_transaction',
          'query_collection',
          'query_balance',
          'search',
          'convert_address',
          'get_standards',
          'validate_transaction',
          'get_review_url'
        ])
      );

      // Explicit `all` and `*` restore the full registry
      process.env.BITBADGES_MCP_TOOLSETS = 'all';
      expect(listTools().length).toBe(all.length);
      process.env.BITBADGES_MCP_TOOLSETS = '*';
      expect(listTools().length).toBe(all.length);
    } finally {
      if (saved === undefined) delete process.env.BITBADGES_MCP_TOOLSETS;
      else process.env.BITBADGES_MCP_TOOLSETS = saved;
    }
  });

  it('defaults bitbadges-builder stdio server to lean core toolset while keeping callTool able to execute any registered tool (BB-405)', async () => {
    const saved = process.env.BITBADGES_MCP_TOOLSETS;
    try {
      delete process.env.BITBADGES_MCP_TOOLSETS;

      // Default resolution: unset CLI flag + unset/empty/comma-only env var -> 'core'
      expect(DEFAULT_BUILDER_TOOLSETS).toBe('core');
      expect(resolveBuilderToolsets(undefined, undefined)).toBe('core');
      expect(resolveBuilderToolsets(undefined, '')).toBe('core');
      expect(resolveBuilderToolsets(undefined, '   ')).toBe('core');
      expect(resolveBuilderToolsets(undefined, ',')).toBe('core');
      expect(resolveBuilderToolsets(undefined, ',,,')).toBe('core');
      expect(resolveBuilderToolsets(undefined, ' , , ')).toBe('core');
      expect(resolveBuilderToolsets(',', ',,,')).toBe('core');
      expect(resolveBuilderToolsets(',', 'query')).toBe('query');
      expect(listTools(resolveBuilderToolsets(undefined, ',,,')).length).toBe(CORE_TOOL_NAMES.size);
      expect(resolveBuilderToolsets(undefined, 'all')).toBe('all');
      expect(resolveBuilderToolsets(undefined, '*')).toBe('*');
      expect(resolveBuilderToolsets('all', 'core')).toBe('all');
      expect(resolveBuilderToolsets('query,docs', 'all')).toBe('query,docs');

      // Server configured via the binary's default toolset resolution exposes only `core` in tools/list
      const defaultHandled = handleBuilderCliArgs([]);
      const defaultServer = createServer({ toolsets: resolveBuilderToolsets(defaultHandled.toolsets) });
      const client = new Client({ name: 'core-default-test', version: '1.0.0' });
      const [cTransport, sTransport] = InMemoryTransport.createLinkedPair();
      await defaultServer.connect(sTransport);
      await client.connect(cTransport);
      try {
        const listed = (await client.listTools()).tools;
        const listedNames = new Set(listed.map((t) => t.name));
        expect(listed.length).toBe(CORE_TOOL_NAMES.size);
        expect(listed.map((t) => t.name).sort()).toEqual([...CORE_TOOL_NAMES].sort());

        // Regression: initialize.instructions on default `core` server must only steer to tools in tools/list
        const coreInstructions = client.getInstructions() ?? '';
        expect(coreInstructions).toContain('compile_spec');
        for (const absent of [
          'list_skills',
          'get_skill_instructions',
          'build_payment_request_v2',
          'reset_session',
          'get_transaction'
        ]) {
          expect(coreInstructions).not.toContain(absent);
        }
        const mentionedInInstructions = (coreInstructions.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g) ?? []).filter(
          (n) => n in toolRegistry
        );
        expect(mentionedInInstructions.length).toBeGreaterThan(0);
        for (const name of mentionedInInstructions) {
          expect(listedNames.has(name)).toBe(true);
        }

        // Non-core registered tools remain callable via callTool even when filtered out of tools/list
        expect(CORE_TOOL_NAMES.has('get_current_timestamp')).toBe(false);
        const nonCoreRes = await client.callTool({ name: 'get_current_timestamp', arguments: {} });
        expect(nonCoreRes.isError).toBeFalsy();

        // BB-574: Every `mcp` tool in get_standards (all standards) is either in tools/list or carries an explicit enable-toolset hint
        const allStandardsRes = await client.callTool({ name: 'get_standards', arguments: {} });
        expect(allStandardsRes.isError).toBeFalsy();
        const allStandards = allStandardsRes.structuredContent as any;
        expect(allStandards.mcpToolset?.active).toBe('core');
        expect(allStandards.mcpToolset?.enableStandardsHint).toContain('--toolsets core,standards');
        expect(allStandards.mcpToolset?.enableStandardsHint).toContain('BITBADGES_MCP_TOOLSETS=core,standards');

        const validToolsetSet = new Set<string>(MCP_TOOLSET_NAMES);
        for (const summary of allStandards.standards as Array<{ id: string }>) {
          const detailRes = await client.callTool({ name: 'get_standards', arguments: { id: summary.id } });
          expect(detailRes.isError).toBeFalsy();
          const detail = (detailRes.structuredContent as any).standards[0];
          const ops = [...(detail.builders ?? []), ...(detail.actions ?? [])];
          for (const op of ops) {
            expect(Array.isArray(op.mcpToolsets) && op.mcpToolsets.length > 0).toBe(true);
            for (const ts of op.mcpToolsets as string[]) {
              expect(validToolsetSet.has(ts)).toBe(true);
            }
            if (listedNames.has(op.mcp)) {
              expect(op.mcpListed).toBe(true);
              expect(op.mcpEnableHint).toBeUndefined();
            } else {
              expect(op.mcpListed).toBe(false);
              expect(typeof op.mcpEnableHint).toBe('string');
              expect(op.mcpEnableHint).toContain('--toolsets ');
              expect(op.mcpEnableHint).toContain('BITBADGES_MCP_TOOLSETS=');
              const flagMatch = (op.mcpEnableHint as string).match(/--toolsets ([a-z0-9,_*]+)/i);
              expect(flagMatch).not.toBeNull();
              expect(validateBuilderToolsets(flagMatch![1]).valid).toBe(true);
            }
          }
        }

        // Verify smart-token detail points to compile_spec, CLI, and real toolsets
        const smartTokenRes = await client.callTool({ name: 'get_standards', arguments: { id: 'smart-token' } });
        const smartToken = (smartTokenRes.structuredContent as any).standards[0];
        expect(smartToken.compileSpecKind).toBe('smart_token');
        expect(smartToken.builders[0].mcp).toBe('build_smart_token');
        expect(smartToken.builders[0].mcpListed).toBe(false);
        expect(smartToken.builders[0].mcpEnableHint).toContain('compile_spec');
        expect(smartToken.builders[0].mcpEnableHint).toContain('smart_token');
        expect(smartToken.builders[0].mcpEnableHint).toContain('bb build smart-token');
        expect(smartToken.builders[0].mcpEnableHint).toContain('--toolsets core,standards');
        expect(smartToken.builders[0].mcpEnableHint).toContain('--toolsets core,build');

        // Verify fetch_docs task:* bundles also surface toolset status + enable hint in core mode
        for (const taskId of ['subscription', 'payment-request', 'smart-token', 'credit-token', 'spendable-credit']) {
          const docRes = await client.callTool({ name: 'fetch_docs', arguments: { topic: `task:${taskId}` } });
          expect(docRes.isError).toBeFalsy();
          const bundle = JSON.parse((docRes.structuredContent as any).content);
          expect(bundle.mcpTool.tool).toBe(bundle.contract.example.tool);
          expect(bundle.mcpTool.listed).toBe(false);
          expect(bundle.mcpTool.toolsets).toEqual(expect.arrayContaining(['standards', 'build']));
          expect(bundle.mcpTool.enableToolsetHint).toContain('--toolsets core,standards');
          expect(bundle.mcpTool.enableToolsetHint).toContain('BITBADGES_MCP_TOOLSETS=core,standards');
          expect(bundle.mcpTool.enableToolsetHint).toContain(`bb build ${taskId}`);
          if (taskId === 'smart-token' || taskId === 'subscription') {
            expect(bundle.mcpTool.enableToolsetHint).toContain('compile_spec');
          }
        }
      } finally {
        await client.close();
        await defaultServer.close();
      }

      // Enabling `core,build` lists build_* builders (no enable hint) while keeping standard_* actions hinted
      const buildServer = createServer({ toolsets: 'core,build' });
      const buildClient = new Client({ name: 'core-build-test', version: '1.0.0' });
      const [bCTransport, bSTransport] = InMemoryTransport.createLinkedPair();
      await buildServer.connect(bSTransport);
      await buildClient.connect(bCTransport);
      try {
        const smartRes = await buildClient.callTool({ name: 'get_standards', arguments: { id: 'smart-token' } });
        const smart = (smartRes.structuredContent as any).standards[0];
        expect(smart.builders[0].mcpListed).toBe(true);
        expect(smart.builders[0].mcpEnableHint).toBeUndefined();
        expect(smart.actions[0].mcpListed).toBe(false);
        expect(smart.actions[0].mcpEnableHint).toContain('--toolsets core,build,standards');

        const taskRes = await buildClient.callTool({ name: 'fetch_docs', arguments: { topic: 'task:smart-token' } });
        const bundle = JSON.parse((taskRes.structuredContent as any).content);
        expect(bundle.mcpTool.listed).toBe(true);
        expect(bundle.mcpTool.enableToolsetHint).toBeUndefined();
      } finally {
        await buildClient.close();
        await buildServer.close();
      }

      // Remote core mode clearly marks local-only standard_* actions as unavailable in remote HTTP mode
      const remoteCoreServer = createServer({ mode: 'remote', toolsets: 'core' });
      const remoteCoreClient = new Client({ name: 'remote-core-test', version: '1.0.0' });
      const [rCTransport, rSTransport] = InMemoryTransport.createLinkedPair();
      await remoteCoreServer.connect(rSTransport);
      await remoteCoreClient.connect(rCTransport);
      try {
        const smartRes = await remoteCoreClient.callTool({ name: 'get_standards', arguments: { id: 'smart-token' } });
        const smart = (smartRes.structuredContent as any).standards[0];
        expect(smart.builders[0].mcpListed).toBe(false);
        expect(smart.builders[0].mcpEnableHint).toContain('--toolsets core,standards');
        expect(smart.actions[0].mcpListed).toBe(false);
        expect(smart.actions[0].mcpEnableHint).toContain('remote HTTP MCP mode');
      } finally {
        await remoteCoreClient.close();
        await remoteCoreServer.close();
      }

      // Opting into `--toolsets all` exposes the entire registry and full instructions
      const allHandled = handleBuilderCliArgs(['--toolsets', 'all']);
      const allServer = createServer({ toolsets: resolveBuilderToolsets(allHandled.toolsets) });
      const allClient = new Client({ name: 'all-opt-in-test', version: '1.0.0' });
      const [allCTransport, allSTransport] = InMemoryTransport.createLinkedPair();
      await allServer.connect(allSTransport);
      await allClient.connect(allCTransport);
      try {
        const allListed = (await allClient.listTools()).tools;
        expect(allListed.length).toBe(Object.keys(toolRegistry).length);
        const allInstructions = allClient.getInstructions() ?? '';
        expect(allInstructions).toContain('list_skills');
        expect(allInstructions).toContain('get_skill_instructions');
        expect(allInstructions).toContain('reset_session');
        expect(allInstructions).toContain('get_transaction');

        const smartAllRes = await allClient.callTool({ name: 'get_standards', arguments: { id: 'smart-token' } });
        const smartAllBody = smartAllRes.structuredContent as any;
        expect(smartAllBody.mcpToolset).toBeUndefined();
        for (const op of [...smartAllBody.standards[0].builders, ...smartAllBody.standards[0].actions]) {
          expect(op.mcpListed).toBe(true);
          expect(op.mcpEnableHint).toBeUndefined();
        }
        const taskAllRes = await allClient.callTool({ name: 'fetch_docs', arguments: { topic: 'task:smart-token' } });
        const taskAllBundle = JSON.parse((taskAllRes.structuredContent as any).content);
        expect(taskAllBundle.mcpTool.listed).toBe(true);
        expect(taskAllBundle.mcpTool.enableToolsetHint).toBeUndefined();
      } finally {
        await allClient.close();
        await allServer.close();
      }
    } finally {
      if (saved === undefined) delete process.env.BITBADGES_MCP_TOOLSETS;
      else process.env.BITBADGES_MCP_TOOLSETS = saved;
    }
  });

  it('supports remote mode instructions, single-source-of-truth remoteSafe filtering, annotations, and 8 MCP prompts (BB-361, BB-369)', () => {
    expect(getServerInstructions('remote')).toContain('REMOTE HTTP MODE');
    expect(LOCAL_ONLY_MCP_TOOLS.has('run_lifecycle')).toBe(true);
    expect(LOCAL_ONLY_MCP_TOOLS.has('lifecycle_schema')).toBe(true);
    expect(LOCAL_ONLY_MCP_TOOLS.has('request_browser_review')).toBe(true);
    expect(LOCAL_ONLY_MCP_TOOLS.has('run_bitbadges_script')).toBe(true);
    expect(isToolRemoteSafe('request_browser_review')).toBe(false);
    expect(isToolRemoteSafe('run_lifecycle')).toBe(false);
    expect(isToolRemoteSafe('lifecycle_schema')).toBe(false);
    expect(isToolRemoteSafe('run_bitbadges_script')).toBe(false);

    // All standard_* CLI-spawning tools MUST be remoteSafe: false
    const standardCliTools = Object.keys(toolRegistry).filter((n) => n.startsWith('standard_'));
    expect(standardCliTools.length).toBeGreaterThan(0);
    for (const name of standardCliTools) {
      expect(isToolRemoteSafe(name)).toBe(false);
      expect(LOCAL_ONLY_MCP_TOOLS.has(name)).toBe(true);
    }

    // All 24 process-global stateful session tools MUST be remoteSafe: false
    const statefulSessionTools = [
      'flag_review_item',
      'set_standards',
      'set_valid_token_ids',
      'set_default_balances',
      'set_permissions',
      'set_invariants',
      'set_manager',
      'set_collection_metadata',
      'set_token_metadata',
      'set_custom_data',
      'set_mint_escrow_coins',
      'add_approval',
      'add_preset_approval',
      'remove_approval',
      'set_approval_metadata',
      'add_alias_path',
      'remove_alias_path',
      'add_cosmos_wrapper_path',
      'remove_cosmos_wrapper_path',
      'add_transfer',
      'remove_transfer',
      'get_transaction',
      'reset_session',
      'set_is_archived'
    ];
    for (const name of statefulSessionTools) {
      expect(isToolRemoteSafe(name)).toBe(false);
      expect(LOCAL_ONLY_MCP_TOOLS.has(name)).toBe(true);
    }

    // Canonical spec tools registered in toolRegistry & remoteSafe: true (no duplicate verify_standards)
    for (const name of ['compile_spec', 'decompile_collection', 'diff_compile_spec', 'simulate_transaction_diff']) {
      expect(name in toolRegistry).toBe(true);
      expect(isToolRemoteSafe(name)).toBe(true);
    }
    expect('verify_standards' in toolRegistry).toBe(false);

    expect(inferToolAnnotations('compile_spec').readOnlyHint).toBe(true);
    expect(inferToolAnnotations('describe_sdk').readOnlyHint).toBe(true);
    expect(inferToolAnnotations('get_review_url')).toMatchObject({ readOnlyHint: false, openWorldHint: true });
    expect(inferToolAnnotations('reset_session').destructiveHint).toBe(true);
    const localPrompts = getWorkflowPrompts('local');
    const remotePrompts = getWorkflowPrompts('remote');
    expect(localPrompts).toHaveLength(8);
    expect(remotePrompts.find((p) => p.name === 'broadcast')?.description).toContain('remote mode');
    expect(() => createServer({ mode: 'remote' })).not.toThrow();
  });

  it('guards prototype lookups in callTool, returns unknown_tool for nonexistent tools in remote mode, and filters search_api in remote mode', async () => {
    const protoRes = await callTool('toString', {});
    expect(protoRes.isError).toBe(true);
    expect(protoRes.error?.code).toBe('unknown_tool');

    const remoteServer = createServer({ mode: 'remote' });
    const client = new Client({ name: 'remote-hardening-test', version: '1.0.0' });
    const [cTransport, sTransport] = InMemoryTransport.createLinkedPair();
    await remoteServer.connect(sTransport);
    await client.connect(cTransport);
    try {
      const unknownRes = await client.callTool({ name: 'nonexistent_tool_xyz', arguments: {} });
      expect(unknownRes.isError).toBe(true);
      expect((unknownRes.structuredContent as any)?.error?.code).toBe('unknown_tool');

      const searchRes = await client.callTool({ name: 'search_api', arguments: { query: 'lifecycle', limit: 50 } });
      expect(searchRes.isError).toBeFalsy();
      const toolNames = ((searchRes.structuredContent as any)?.mcpTools ?? []).map((t: any) => t.name);
      expect(toolNames).not.toContain('run_lifecycle');
      expect(toolNames).not.toContain('run_bitbadges_script');
      expect(toolNames).not.toContain('set_standards');
    } finally {
      await client.close();
      await remoteServer.close();
    }
  });

  it('createServer({ mode: "local" }) does not eagerly load any of the 14 CLI command surfaces at construction time', () => {
    const allSurfaces = [
      'pay-requests',
      'subscriptions',
      'standards',
      'smart-tokens',
      'vault',
      'ibc-token',
      'issuer-controlled',
      'spendable-credits',
      'credit-tokens',
      'products',
      'auctions',
      'crowdfunds',
      'bounties',
      'prediction-markets'
    ];
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { createServer: freshCreateServer } = require('./server.js');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { isStandardActionSurfaceLoaded } = require('./tools/standardActions.js');
      freshCreateServer({ mode: 'local' });
      for (const surface of allSurfaces) {
        expect(isStandardActionSurfaceLoaded(surface)).toBe(false);
      }
    });
  });
});

