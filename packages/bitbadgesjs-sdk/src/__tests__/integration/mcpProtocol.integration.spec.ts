/**
 * Full MCP Protocol Integration Suite.
 *
 * Exercises the BitBadges Builder MCP server end-to-end over:
 *   1. `InMemoryTransport` (local mode, remote mode, `BITBADGES_MCP_TOOLSETS`,
 *      all `bitbadges://` resources, all 8 workflow prompts, stateful multi-step
 *      builder session, and schema-rejection contracts).
 *   2. Real `StdioClientTransport` spawning the compiled `dist/cjs/builder/index.js`
 *      binary (falling back to `bun src/builder/index.ts` if dist has not been
 *      built yet so the suite never silently skips).
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer, getWorkflowPrompts, LOCAL_ONLY_MCP_TOOLS } from '@/builder/server.js';
import { CORE_TOOL_NAMES, toolRegistry } from '@/builder/tools/registry.js';
import { encodeMsgFromJson } from '@/transactions/messages/fromJson.js';

const SDK_ROOT = path.resolve(__dirname, '../../..');
const DIST_BUILDER_ENTRY = path.join(SDK_ROOT, 'dist/cjs/builder/index.js');
const SRC_BUILDER_ENTRY = path.join(SDK_ROOT, 'src/builder/index.ts');

const CREATOR_BB = 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm';
const FOREVER = [{ start: '1', end: '18446744073709551615' }];

async function connectInMemory(options: Parameters<typeof createServer>[0] = {}) {
  const server = createServer(options);
  const client = new Client({ name: 'mcp-protocol-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    server,
    client,
    close: async () => {
      await client.close();
      await server.close();
    }
  };
}

describe('MCP Protocol Integration Suite (InMemoryTransport)', () => {
  it('initializes with server metadata, capabilities, and steering instructions', async () => {
    const conn = await connectInMemory({ mode: 'local' });
    try {
      const serverVersion = conn.client.getServerVersion();
      expect(serverVersion?.name).toBe('bitbadges-builder');
      expect(serverVersion?.version).toMatch(/^\d+\.\d+\.\d+/);

      const caps = conn.client.getServerCapabilities();
      expect(caps?.tools).toBeDefined();
      expect(caps?.resources).toBeDefined();
      expect(caps?.prompts).toBeDefined();

      const instructions = conn.client.getInstructions();
      expect(typeof instructions).toBe('string');
      expect(instructions).toContain('BitBadges MCP adapter');
    } finally {
      await conn.close();
    }
  });

  it('listTools enforces local vs remote capability boundaries and BITBADGES_MCP_TOOLSETS filtering', async () => {
    const prevEnv = process.env.BITBADGES_MCP_TOOLSETS;
    delete process.env.BITBADGES_MCP_TOOLSETS;

    const localConn = await connectInMemory({ mode: 'local' });
    const remoteConn = await connectInMemory({ mode: 'remote' });
    const filteredConn = await connectInMemory({ mode: 'local', toolsets: 'validate' });
    const envFilteredConn = await connectInMemory({ mode: 'local' });

    try {
      const localTools = (await localConn.client.listTools()).tools;
      const remoteTools = (await remoteConn.client.listTools()).tools;
      const validateTools = (await filteredConn.client.listTools()).tools;

      process.env.BITBADGES_MCP_TOOLSETS = 'query,docs';
      const envTools = (await envFilteredConn.client.listTools()).tools;

      expect(localTools.length).toBeGreaterThan(30);
      expect(remoteTools.length).toBeGreaterThan(10);
      expect(remoteTools.length).toBeLessThan(localTools.length);

      // Every listed tool carries valid MCP annotations and object inputSchema
      for (const tool of localTools) {
        expect(typeof tool.name).toBe('string');
        expect(tool.inputSchema?.type).toBe('object');
        expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
        expect(typeof tool.annotations?.destructiveHint).toBe('boolean');
        expect(typeof tool.annotations?.idempotentHint).toBe('boolean');
        expect(typeof tool.annotations?.openWorldHint).toBe('boolean');
      }

      // Remote mode excludes every local-only tool
      const remoteNames = new Set(remoteTools.map((t) => t.name));
      expect(LOCAL_ONLY_MCP_TOOLS.size).toBeGreaterThan(0);
      for (const localOnly of LOCAL_ONLY_MCP_TOOLS) {
        expect(remoteNames.has(localOnly)).toBe(false);
      }

      // Calling a local-only tool on remote server returns ERR_LOCAL_ONLY_TOOL
      const sampleLocalOnly = [...LOCAL_ONLY_MCP_TOOLS][0];
      const denied = await remoteConn.client.callTool({ name: sampleLocalOnly, arguments: {} });
      expect(denied.isError).toBe(true);
      expect((denied.structuredContent as any)?.error?.code).toBe('ERR_LOCAL_ONLY_TOOL');

      // Explicit toolsets option narrows tool list cleanly
      const validateNames = new Set(validateTools.map((t) => t.name));
      expect(validateNames.has('validate_transaction')).toBe(true);
      expect(validateNames.has('review_collection')).toBe(true);
      expect(validateTools.length).toBeLessThan(localTools.length);

      // BITBADGES_MCP_TOOLSETS env var is respected when options.toolsets is omitted
      expect(envTools.length).toBeGreaterThan(0);
      expect(envTools.length).toBeLessThan(localTools.length);
    } finally {
      if (prevEnv === undefined) delete process.env.BITBADGES_MCP_TOOLSETS;
      else process.env.BITBADGES_MCP_TOOLSETS = prevEnv;
      await Promise.all([localConn.close(), remoteConn.close(), filteredConn.close(), envFilteredConn.close()]);
    }
  });

  it('listResources and readResource succeed for EVERY registered bitbadges:// URI', async () => {
    const conn = await connectInMemory({ mode: 'local' });
    try {
      const { resources } = await conn.client.listResources();
      expect(resources.length).toBeGreaterThan(5);

      for (const res of resources) {
        expect(res.uri).toMatch(/^bitbadges:\/\//);
        const read = await conn.client.readResource({ uri: res.uri });
        expect(read.contents.length).toBeGreaterThan(0);
        const content = read.contents[0] as { uri: string; mimeType?: string; text?: string };
        expect(content.uri).toBe(res.uri);
        expect(typeof content.text).toBe('string');
        expect((content.text ?? '').trim().length).toBeGreaterThan(20);
      }

      await expect(conn.client.readResource({ uri: 'bitbadges://does-not-exist-guardrail' })).rejects.toThrow();
    } finally {
      await conn.close();
    }
  });

  it('listPrompts and getPrompt work for all 8 workflow prompts in local and remote modes', async () => {
    for (const mode of ['local', 'remote'] as const) {
      const conn = await connectInMemory({ mode });
      try {
        const { prompts } = await conn.client.listPrompts();
        const expected = getWorkflowPrompts(mode);
        expect(prompts.length).toBe(8);
        expect(prompts.map((p) => p.name)).toEqual(expected.map((p) => p.name));

        for (const p of prompts) {
          const args: Record<string, string> = {};
          for (const a of p.arguments ?? []) {
            args[a.name] = `sample-${a.name}`;
          }
          const result = await conn.client.getPrompt({ name: p.name, arguments: args });
          expect(result.description).toBe(p.description);
          expect(result.messages.length).toBeGreaterThan(0);
          expect(result.messages[0].role).toBe('user');
          expect((result.messages[0].content as any).text).toContain(p.description);
        }

        await expect(conn.client.getPrompt({ name: 'nonexistent_prompt' })).rejects.toThrow(/Unknown prompt/i);
      } finally {
        await conn.close();
      }
    }
  });

  it('executes a full stateful multi-step builder session end-to-end', async () => {
    const conn = await connectInMemory({ mode: 'local' });
    const sessionId = 'mcp-protocol-e2e-session';
    try {
      // 1. reset_session
      const reset = await conn.client.callTool({
        name: 'reset_session',
        arguments: { sessionId }
      });
      expect(reset.isError).toBeFalsy();
      expect((reset.structuredContent as any)?.success).toBe(true);

      // 2. set_standards
      const standards = await conn.client.callTool({
        name: 'set_standards',
        arguments: {
          sessionId,
          creatorAddress: CREATOR_BB,
          standards: ['NFTs']
        }
      });
      expect(standards.isError).toBeFalsy();
      expect((standards.structuredContent as any)?.standards).toEqual(['NFTs']);

      // 3. set_valid_token_ids
      const validIds = await conn.client.callTool({
        name: 'set_valid_token_ids',
        arguments: {
          sessionId,
          creatorAddress: CREATOR_BB,
          tokenIds: [{ start: '1', end: '10' }]
        }
      });
      expect(validIds.isError).toBeFalsy();

      // 4. set_collection_metadata
      const meta = await conn.client.callTool({
        name: 'set_collection_metadata',
        arguments: {
          sessionId,
          creatorAddress: CREATOR_BB,
          name: 'Protocol Test Pass',
          description: 'End-to-end MCP stateful builder collection.',
          image: 'https://cdn.bitbadges.io/meta/pass.png'
        }
      });
      expect(meta.isError).toBeFalsy();

      // 5. add_approval
      const approval = await conn.client.callTool({
        name: 'add_approval',
        arguments: {
          sessionId,
          creatorAddress: CREATOR_BB,
          approvalId: 'public-mint-pass',
          fromListId: 'Mint',
          toListId: 'All',
          initiatedByListId: 'All',
          tokenIds: [{ start: '1', end: '10' }],
          transferTimes: FOREVER,
          ownershipTimes: FOREVER,
          approvalCriteria: {
            overridesFromOutgoingApprovals: true,
            maxNumTransfers: {
              overallMaxNumTransfers: '10',
              perToAddressMaxNumTransfers: '1',
              perFromAddressMaxNumTransfers: '0',
              perInitiatedByAddressMaxNumTransfers: '1',
              amountTrackerId: 'public-mint-pass'
            },
            coinTransfers: [
              {
                to: CREATOR_BB,
                coins: [{ denom: 'ubadge', amount: '1000000000' }]
              }
            ]
          }
        }
      });
      expect(approval.isError).toBeFalsy();

      // 6. validate_transaction (reads session automatically)
      const validated = await conn.client.callTool({
        name: 'validate_transaction',
        arguments: { sessionId }
      });
      expect(validated.isError).toBeFalsy();
      const valData = validated.structuredContent as any;
      expect(valData?.valid).toBe(true);

      // 7. get_transaction -> verify exported tx JSON encodes cleanly to protobuf
      const txResp = await conn.client.callTool({
        name: 'get_transaction',
        arguments: { sessionId, creatorAddress: CREATOR_BB }
      });
      expect(txResp.isError).toBeFalsy();
      const txOut = txResp.structuredContent as any;
      const txObj = txOut?.transaction ?? txOut;
      expect(Array.isArray(txObj?.messages)).toBe(true);
      expect(txObj.messages.length).toBeGreaterThan(0);

      // 8. review_collection (pass exported transaction)
      const reviewed = await conn.client.callTool({
        name: 'review_collection',
        arguments: { collection: txObj }
      });
      expect(reviewed.isError).toBeFalsy();
      const reviewData = reviewed.structuredContent as any;
      expect(Array.isArray(reviewData?.findings)).toBe(true);
      expect(reviewData?.summary).toBeDefined();

      const firstMsg = txObj.messages[0];
      expect(firstMsg.value.standards).toEqual(['NFTs']);
      expect(firstMsg.value.validTokenIds).toEqual([{ start: '1', end: '10' }]);
      expect(firstMsg.value.collectionApprovals.some((a: any) => a.approvalId === 'public-mint-pass')).toBe(true);

      const proto = encodeMsgFromJson(firstMsg);
      expect(proto.toBinary().length).toBeGreaterThan(0);
    } finally {
      await conn.client.callTool({ name: 'reset_session', arguments: { sessionId } }).catch(() => {});
      await conn.close();
    }
  });

  it('enforces schema-rejection contracts on missing required fields, wrong types, and unknown tools', async () => {
    const conn = await connectInMemory({ mode: 'local' });
    try {
      // Missing required field (`standards` omitted)
      const missingReq = await conn.client.callTool({
        name: 'set_standards',
        arguments: { sessionId: 'schema-reject-test' }
      });
      expect(missingReq.isError).toBe(true);

      // Wrong argument key (`id` instead of `skillId`)
      const wrongKey = await conn.client.callTool({
        name: 'get_skill_instructions',
        arguments: { id: 'payment-obligations' }
      });
      expect(wrongKey.isError).toBe(true);

      // Wrong type (`standards` as number instead of array of strings)
      const wrongType = await conn.client.callTool({
        name: 'set_standards',
        arguments: { standards: 12345 }
      });
      expect(wrongType.isError).toBe(true);

      // Invalid enum / nested schema (`build_payment_request_v2`)
      const invalidV2 = await conn.client.callTool({
        name: 'build_payment_request_v2',
        arguments: { version: 2, kind: 'not-a-valid-kind', obligations: [] }
      });
      expect(invalidV2.isError).toBe(true);

      // Unknown tool name
      const unknown = await conn.client.callTool({
        name: 'definitely_not_a_real_tool_name',
        arguments: {}
      });
      expect(unknown.isError).toBe(true);
    } finally {
      await conn.close();
    }
  });
});

describe('MCP Protocol Integration Suite (StdioClientTransport subprocess)', () => {
  it('completes initialize, listTools, listResources, readResource, listPrompts, getPrompt, and callTool over real stdio', async () => {
    const useDist = fs.existsSync(DIST_BUILDER_ENTRY);
    const command = useDist ? 'node' : 'bun';
    const args = useDist ? [DIST_BUILDER_ENTRY] : [SRC_BUILDER_ENTRY];

    const cleanEnv: Record<string, string> = Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[0] !== 'BITBADGES_MCP_TOOLSETS'
      )
    );

    const transport = new StdioClientTransport({
      command,
      args,
      cwd: SDK_ROOT,
      env: cleanEnv,
      stderr: 'pipe'
    });
    const client = new Client({ name: 'mcp-stdio-integration-test', version: '1.0.0' });

    await client.connect(transport);
    try {
      expect(client.getServerVersion()?.name).toBe('bitbadges-builder');

      // Default bitbadges-builder launch exposes the lean `core` toolset (not all 170+ tools)
      const { tools } = await client.listTools();
      const listedNames = new Set(tools.map((t) => t.name));
      expect(tools.length).toBe(CORE_TOOL_NAMES.size);
      expect(tools.map((t) => t.name).sort()).toEqual([...CORE_TOOL_NAMES].sort());

      // initialize.instructions on default core stdio launch only steers to tools present in tools/list
      const defaultInstructions = client.getInstructions() ?? '';
      expect(defaultInstructions).toContain('compile_spec');
      for (const absent of [
        'list_skills',
        'get_skill_instructions',
        'build_payment_request_v2',
        'reset_session',
        'get_transaction'
      ]) {
        expect(defaultInstructions).not.toContain(absent);
      }
      for (const name of (defaultInstructions.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g) ?? []).filter(
        (n) => n in toolRegistry
      )) {
        expect(listedNames.has(name)).toBe(true);
      }

      const { resources } = await client.listResources();
      expect(resources.length).toBeGreaterThan(5);
      const firstRead = await client.readResource({ uri: resources[0].uri });
      expect((firstRead.contents[0] as any)?.text?.length).toBeGreaterThan(20);

      const { prompts } = await client.listPrompts();
      expect(prompts.length).toBe(8);
      const buildPrompt = await client.getPrompt({ name: 'build', arguments: { goal: 'create a vault' } });
      expect(buildPrompt.messages.length).toBeGreaterThan(0);

      // BB-574: Default stdio server annotates unlisted build_*/standard_* tools in get_standards and fetch_docs
      const smartStd = await client.callTool({ name: 'get_standards', arguments: { id: 'smart-token' } });
      expect(smartStd.isError).toBeFalsy();
      const smartStdData = smartStd.structuredContent as any;
      expect(smartStdData.mcpToolset?.active).toBe('core');
      expect(listedNames.has('build_smart_token')).toBe(false);
      expect(smartStdData.standards[0].builders[0].mcpListed).toBe(false);
      expect(smartStdData.standards[0].builders[0].mcpEnableHint).toContain('--toolsets core,standards');
      expect(smartStdData.standards[0].builders[0].mcpEnableHint).toContain('compile_spec');

      const smartTask = await client.callTool({ name: 'fetch_docs', arguments: { topic: 'task:smart-token' } });
      expect(smartTask.isError).toBeFalsy();
      const smartTaskBundle = JSON.parse((smartTask.structuredContent as any).content);
      expect(smartTaskBundle.mcpTool?.tool).toBe('build_smart_token');
      expect(smartTaskBundle.mcpTool?.listed).toBe(false);
      expect(smartTaskBundle.mcpTool?.enableToolsetHint).toContain('--toolsets core,standards');

      // Non-core registered tools remain directly callable via callTool over real stdio
      const badgeInfo = await client.callTool({
        name: 'lookup_token_info',
        arguments: { query: 'BADGE' }
      });
      expect(badgeInfo.isError).toBeFalsy();
      const rawText = (badgeInfo.content as Array<{ text: string }>)[0]?.text ?? '';
      expect(rawText).toContain('ubadge');
      expect(rawText).toContain('9');

      // Schema rejection over real stdio
      const bad = await client.callTool({
        name: 'set_valid_token_ids',
        arguments: { sessionId: 'stdio-reject' }
      });
      expect(bad.isError).toBe(true);
    } finally {
      await client.close();
    }

    // Opting in via `--toolsets all` over real stdio exposes the entire registry
    const allTransport = new StdioClientTransport({
      command,
      args: [...args, '--toolsets', 'all'],
      cwd: SDK_ROOT,
      env: cleanEnv,
      stderr: 'pipe'
    });
    const allClient = new Client({ name: 'mcp-stdio-all-test', version: '1.0.0' });
    await allClient.connect(allTransport);
    try {
      const { tools: allTools } = await allClient.listTools();
      expect(allTools.length).toBe(Object.keys(toolRegistry).length);
      const allInstructions = allClient.getInstructions() ?? '';
      expect(allInstructions).toContain('list_skills');
      expect(allInstructions).toContain('get_skill_instructions');
      expect(allInstructions).toContain('reset_session');
    } finally {
      await allClient.close();
    }

    // Comma-only BITBADGES_MCP_TOOLSETS falls back to lean `core` default rather than exposing all tools
    const commaEnvTransport = new StdioClientTransport({
      command,
      args,
      cwd: SDK_ROOT,
      env: { ...cleanEnv, BITBADGES_MCP_TOOLSETS: ' , , ' },
      stderr: 'pipe'
    });
    const commaEnvClient = new Client({ name: 'mcp-stdio-comma-env-test', version: '1.0.0' });
    await commaEnvClient.connect(commaEnvTransport);
    try {
      const { tools: commaTools } = await commaEnvClient.listTools();
      expect(commaTools.length).toBe(CORE_TOOL_NAMES.size);
      expect(commaTools.map((t) => t.name).sort()).toEqual([...CORE_TOOL_NAMES].sort());
    } finally {
      await commaEnvClient.close();
    }
  }, 30_000);
});
