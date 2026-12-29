/**
 * BitBadges Builder — Model Context Protocol (MCP) stdio transport.
 *
 * Wraps the builder tool/resource registry in the MCP protocol so Claude
 * Desktop and other MCP clients can reach it over stdio. Tool handlers
 * themselves live in `src/builder/tools/registry.ts` and are used unchanged
 * by the in-process CLI path (`bitbadges-cli build/check/explain/...`) and by library
 * consumers (indexer, chain binary delegation, etc.) — the MCP server is
 * just one presentation layer among several.
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema
} from '@modelcontextprotocol/sdk/types.js';

import {
  toolRegistry,
  listTools,
  callTool,
  isToolRemoteSafe,
  parseToolsetsEnv,
  getToolToolsets
} from './tools/registry.js';
import { preloadStandardActionSurfaces } from './tools/standardActions.js';
import { listResources, readResourceAsync } from './resources/registry.js';

/**
 * Tools that rely on local CLI/filesystem/keyring/lifecycle binaries, local browser-review daemons,
 * or local-only Node `vm` Code Mode and are excluded in remote HTTP mode.
 * Derived directly from `toolRegistry` (`entry.remoteSafe !== true`) as a single source of truth.
 */
export const LOCAL_ONLY_MCP_TOOLS: ReadonlySet<string> = new Set<string>(
  Object.keys(toolRegistry).filter((name) => !isToolRemoteSafe(name))
);

export function inferToolAnnotations(toolName: string): {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
} {
  if (toolName === 'get_review_url') {
    return {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true
    };
  }
  const isRead =
    /^(list_|get_|query_|search|lookup_|validate_|verify_|review_|audit_|analyze_|explain_|convert_|derive_|compute_|fetch_|diagnose_|simulate_|compile_|decompile_|diff_compile_|describe_)/.test(
      toolName
    );
  const isDestructive = /^(reset_|remove_|delete_)/.test(toolName);
  const isOpenWorld = /^(query_|lookup_|search$|search_plugins$|fetch_|simulate_transaction$)/.test(toolName);
  return {
    readOnlyHint: isRead,
    destructiveHint: isDestructive,
    idempotentHint: isRead || /^(set_|reset_|remove_|enable_)/.test(toolName),
    openWorldHint: isOpenWorld
  };
}

export function getWorkflowPrompts(mode: 'local' | 'remote' = 'local') {
  return [
    { name: 'build', description: 'Build any BitBadges token/policy cleanly using BitBadgesSpec v1 (compile_spec)', arguments: [{ name: 'goal', required: true }] },
    { name: 'review', description: 'Audit a collection or transaction for retained powers and verify claimed standards', arguments: [{ name: 'target', required: true }] },
    { name: 'simulate', description: 'Compute structured before/after state diff and security invariant proofs', arguments: [{ name: 'transaction', required: true }] },
    { name: 'explain', description: 'Decompile a collection into BitBadgesSpec v1 and explain its rules in plain English', arguments: [{ name: 'collectionId', required: true }] },
    { name: 'query', description: 'Query collections, balances, or docs with strict token budgets', arguments: [{ name: 'question', required: true }] },
    { name: 'address', description: 'Convert bb1/0x addresses and derive IBC backing/alias addresses', arguments: [{ name: 'input', required: true }] },
    { name: 'claim', description: 'Design or audit a BitBadges claim (whitelist, password, codes, token-gated)', arguments: [{ name: 'criteria', required: true }] },
    {
      name: 'broadcast',
      description:
        mode === 'remote'
          ? 'Hand off a verified unsigned transaction to the user wallet via browser review URL (remote mode)'
          : 'Sign and broadcast a verified tx via local bb CLI (dry-run default) or browser handoff',
      arguments: [{ name: 'transaction', required: false }]
    }
  ];
}

function findPackageVersionFrom(startDir: string): string | undefined {
  let directory = startDir;
  for (;;) {
    const file = join(directory, 'package.json');
    if (existsSync(file)) {
      try {
        const pkg = JSON.parse(readFileSync(file, 'utf8'));
        if ((pkg.name === 'bitbadges' || pkg.name === 'bitbadgesjs-sdk') && typeof pkg.version === 'string') {
          return pkg.version;
        }
      } catch {
        // Ignore unreadable package.json and continue walking upward.
      }
    }
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}

/**
 * Resolve the installed `bitbadges` package version from `package.json`.
 * Works across CJS, ESM, Jest, and globally symlinked CLI bin invocations.
 */
export function getBuilderPackageVersion(entryFile?: string): string {
  const candidates: string[] = [];
  if (entryFile) {
    try {
      candidates.push(dirname(realpathSync(entryFile)));
    } catch {
      candidates.push(dirname(entryFile));
    }
  }
  if (typeof __dirname === 'string') {
    candidates.push(__dirname);
  }
  if (process.argv[1]) {
    try {
      candidates.push(dirname(realpathSync(process.argv[1])));
    } catch {
      candidates.push(dirname(process.argv[1]));
    }
  }
  candidates.push(process.cwd());
  candidates.push(join(process.cwd(), 'packages', 'bitbadgesjs-sdk'));

  for (const dir of candidates) {
    const version = findPackageVersionFrom(dir);
    if (version) return version;
  }
  return '0.0.0';
}

export interface CreateServerOptions {
  /** Optional toolset filter override (defaults to `BITBADGES_MCP_TOOLSETS` env var). */
  toolsets?: string | readonly string[];
  /** Transport mode: `local` (default stdio) or `remote` (hosted HTTP — excludes local-only CLI/lifecycle tools). */
  mode?: 'local' | 'remote';
}

/**
 * Create and configure the BitBadges Builder MCP stdio server.
 */

function formatInlineList(items: readonly string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function getActiveListedToolNames(
  mode: 'local' | 'remote',
  toolsets?: string | readonly string[]
): { listedTools: Set<string>; activeToolsets: string } {
  const activeFilter = parseToolsetsEnv(toolsets !== undefined ? toolsets : process.env.BITBADGES_MCP_TOOLSETS);
  const listedTools = new Set<string>(
    Object.keys(toolRegistry).filter((name) => {
      if (mode === 'remote' && !isToolRemoteSafe(name)) return false;
      if (!activeFilter) return true;
      return getToolToolsets(name).some((t) => activeFilter.has(t));
    })
  );
  const activeToolsets = activeFilter ? [...activeFilter].join(',') : 'all';
  return { listedTools, activeToolsets };
}

/**
 * Steering injected into the model's context by MCP clients on `initialize`.
 *
 * Scoped dynamically to the active `mode` and `toolsets` so cold agents are
 * only steered toward tools that are actually exposed in `tools/list`.
 * Keep it short: it is prepended to every conversation, and the depth lives
 * in `bitbadges://master-prompt`.
 */
export function getServerInstructions(
  mode: 'local' | 'remote' = 'local',
  toolsets?: string | readonly string[]
): string {
  const { listedTools: activeTools } = getActiveListedToolNames(mode, toolsets);
  const has = (name: string): boolean => activeTools.has(name);

  const sections: string[] = [];

  if (mode === 'remote') {
    const remoteHighlights = [
      'compile_spec',
      'review_collection',
      'simulate_transaction_diff',
      'get_review_url'
    ].filter(has);
    const remoteGuidance =
      remoteHighlights.length > 0
        ? has('get_review_url')
          ? ` Use ${formatInlineList(remoteHighlights)} for browser wallet handoff.`
          : ` Active stateless tools include ${formatInlineList(remoteHighlights)}.`
        : '';
    sections.push(
      `REMOTE HTTP MODE: Local filesystem, local keyring/burner signing, local bb CLI subprocesses, local browser-bridge daemons, local Go lifecycle binaries, and local Code Mode are unavailable.${remoteGuidance}`
    );
  }

  sections.push(
    'BitBadges MCP adapter. The bb CLI is the primary entry point, including Cosmos chain commands. This server provides unsigned construction, inspection and query tools; it does not sign or broadcast and never needs private keys.'
  );

  const hasSkillDiscovery = has('list_skills') && has('get_skill_instructions');
  const workflowParts: string[] = [];

  if (hasSkillDiscovery) {
    workflowParts.push(
      'Start with list_skills, then get_skill_instructions with {"skillId":"<id>"}. CLI equivalents are bb dev skills and bb dev skills <id>. Load only the instructions needed for the task.'
    );
  }

  if (has('compile_spec')) {
    const specClauses = [
      `${hasSkillDiscovery ? 'Use' : 'Start with'} compile_spec (BitBadgesSpec v1) to build collections and policies`
    ];
    if (has('diff_compile_spec')) {
      specClauses.push('diff_compile_spec to compute minimal updates to existing collections');
    }
    if (has('decompile_collection')) {
      specClauses.push('decompile_collection to inspect existing collections as BitBadgesSpec v1');
    }
    workflowParts.push(`${formatInlineList(specClauses)}.`);
  } else if (has('decompile_collection')) {
    workflowParts.push('Decompile existing collections into BitBadgesSpec v1 with decompile_collection.');
  }

  if (!hasSkillDiscovery) {
    const docDiscoveryTools = ['get_standards', 'fetch_docs', 'search_knowledge_base'].filter(has);
    if (docDiscoveryTools.length > 0) {
      workflowParts.push(
        `Use ${formatInlineList(docDiscoveryTools)} for standards and protocol reference, or read MCP resources such as bitbadges://master-prompt.`
      );
    }
  }

  if (has('build_payment_request_v2')) {
    workflowParts.push(
      'Prefer shipped high-level builders: build_payment_request_v2 supports frozen invoice obligations and repeatable payment links.'
    );
  }

  const queryAndInspectTools = [
    'query_collection',
    'query_balance',
    'search',
    'explain_collection',
    'convert_address'
  ].filter(has);
  if (queryAndInspectTools.length > 0 && !(hasSkillDiscovery && has('reset_session'))) {
    workflowParts.push(`For live state inspection and utilities, use ${formatInlineList(queryAndInspectTools)}.`);
  }

  workflowParts.push(
    'Other CLI presets are discoverable with bb build --help; do not assume every CLI action has an MCP equivalent.'
  );
  sections.push(workflowParts.join(' '));

  if (has('reset_session') && has('get_transaction')) {
    sections.push(
      "For advanced session-based construction, read bitbadges://master-prompt. Use a distinct sessionId for each independent build, pass creatorAddress explicitly, and apply mutations in dependency order. Calls without a sessionId share a default session; reset_session before reusing it. Do not reset another build's session."
    );
  }

  const reviewAndHandoffParts: string[] = [];
  const verifyTools = [
    'validate_transaction',
    'review_collection',
    'simulate_transaction',
    'simulate_transaction_diff'
  ].filter(has);
  if (verifyTools.length > 0) {
    const simNote =
      has('simulate_transaction') || has('simulate_transaction_diff')
        ? ' If simulation is unavailable or unsupported, report that instead of claiming success.'
        : '';
    reviewAndHandoffParts.push(
      `After construction, use ${formatInlineList(verifyTools)} for the exact proposal and signer. Correct errors and assess warnings.${simNote}`
    );
  }

  if (has('get_transaction') && has('get_review_url')) {
    reviewAndHandoffParts.push(
      'Export with get_transaction; get_review_url creates a user review handoff, not a confirmed payment.'
    );
  } else if (has('get_transaction')) {
    reviewAndHandoffParts.push('Export with get_transaction.');
  } else if (has('get_review_url')) {
    reviewAndHandoffParts.push('get_review_url creates a user review handoff, not a confirmed payment.');
  } else if (has('request_browser_review')) {
    reviewAndHandoffParts.push(
      'request_browser_review creates a pending browser signing request, not a confirmed payment.'
    );
  }

  reviewAndHandoffParts.push(
    "CLI users can continue with bb check, bb simulate and bb deploy --browser with the expected signer. Browser wallet signing requires the user's wallet; agent-owned wallets are a separate authorized CLI signing path."
  );
  sections.push(reviewAndHandoffParts.join(' '));

  sections.push(
    'Inspect isError and structured results. Proposed, signed, submitted, confirmed and indexed are different states. A returned hash is not confirmation, and unknown outcomes must be reconciled before retries.'
  );

  sections.push(
    "Follow each tool's schema exactly. Integer amounts, IDs and timestamp bounds generally use decimal strings; schema literals such as PaymentRequestV2 version: 2 are numeric. Direct invoice payments do not provide cancellation, refunds, escrow or prorations. Never imply that descriptive metadata or skill prose enforces a guardrail."
  );

  return sections.join('\n\n');
}

export function createServer(options: CreateServerOptions = {}): Server {
  const mode: 'local' | 'remote' = options.mode ?? 'local';
  const server = new Server(
    {
      name: 'bitbadges-builder',
      version: getBuilderPackageVersion()
    },
    {
      capabilities: {
        tools: { listChanged: true },
        resources: {},
        prompts: {}
      },
      instructions: getServerInstructions(mode, options.toolsets)
    }
  );

  // ListTools — dump registered tools in registry order (honoring BITBADGES_MCP_TOOLSETS + remoteSafe + MCP annotations).
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    if (mode === 'local') {
      const active = parseToolsetsEnv(options.toolsets !== undefined ? options.toolsets : process.env.BITBADGES_MCP_TOOLSETS);
      if (!active || active.has('standards')) {
        await preloadStandardActionSurfaces();
      }
    }
    const tools = listTools(options.toolsets, { remoteOnly: mode === 'remote' }).map((t) => ({
      ...t,
      annotations: inferToolAnnotations(t.name)
    }));
    return { tools };
  });

  // CallTool — dispatch through canonical toolRegistry, enforcing remote-vs-local capability boundaries.
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const isRegistered = Object.prototype.hasOwnProperty.call(toolRegistry, name);
    if (mode === 'remote' && isRegistered && !isToolRemoteSafe(name)) {
      const err = {
        code: 'ERR_LOCAL_ONLY_TOOL',
        category: 'capability',
        retryable: false,
        fieldPath: 'name',
        message: `Tool ${name} is only available in local stdio mode`,
        fixHint: 'Use remote-compatible tools (compile_spec, review_collection, simulate_transaction_diff, get_review_url) or run locally over stdio.'
      };
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(err, null, 2) }],
        structuredContent: { error: err }
      };
    }

    const effectiveArgs =
      mode === 'remote' && name === 'search_api'
        ? { ...(args && typeof args === 'object' ? args : {}), remoteOnly: true }
        : args;

    const { listedTools, activeToolsets } = getActiveListedToolNames(mode, options.toolsets);
    const { text, result, isError, error } = await callTool(name, effectiveArgs, {
      listedTools,
      activeToolsets,
      mode
    });
    const response: any = {
      content: [{ type: 'text', text }],
      ...(error ? { structuredContent: { error } } : {}),
      ...(result !== null && result !== undefined
        ? { structuredContent: typeof result === 'object' && !Array.isArray(result) ? result : { data: result } }
        : {})
    };
    if (isError !== undefined) response.isError = isError;
    return response;
  });

  // Register MCP prompts (8 BitBadges workflows, mode-aware).
  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: getWorkflowPrompts(mode)
  }));
  server.setRequestHandler(GetPromptRequestSchema, async (request) => {
    const pName = request.params.name;
    const found = getWorkflowPrompts(mode).find((p) => p.name === pName);
    if (!found) {
      throw new Error(`Unknown prompt: ${pName}`);
    }
    return {
      description: found.description,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `${found.description}. Arguments: ${JSON.stringify(request.params.arguments ?? {})}`
          }
        }
      ]
    };
  });

  // Touch the registry at boot so any import-time errors surface immediately
  // rather than on first tool call.
  void toolRegistry;

  // Register resource list handler — delegates to the resource registry.
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: listResources()
  }));

  // Register resource read handler — delegates to the bundler-safe async resource loader.
  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const { uri } = request.params;
    const result = await readResourceAsync(uri);
    if (result.isError) {
      throw new Error(result.text);
    }
    return {
      contents: [{ uri: result.uri, mimeType: result.mimeType, text: result.text }]
    };
  });

  return server;
}
