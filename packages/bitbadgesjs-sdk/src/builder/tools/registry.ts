export type { StandardDescriptor, StandardOperation } from '../standards.js';
import { describeStandards } from '../standards.js';
import { normalizeTxMessages } from '../../cli/utils/normalizeMsg.js';
/**
 * Central tool registry.
 *
 * Single source of truth for every builder tool. Used by:
 *  - src/server.ts (Model Context Protocol (MCP) stdio transport — wraps entries into ListTools/CallTool handlers)
 *  - external consumers (e.g. bitbadges-cli) that import this module and invoke
 *    tools as plain functions, bypassing the MCP stdio transport.
 *
 * Each entry has a `tool` schema (for discovery) and a `run` function that takes
 * raw args and returns a structured result. An optional `formatText` controls how
 * the result is serialized for the text content block returned over MCP; by default we JSON
 * stringify. The registry itself is protocol-agnostic — it never returns transport-shaped
 * content blocks directly.
 */

// Import lightweight utilities directly (skipping the barrel `./index.js` so
// `searchKnowledgeBase.ts` and `diagnoseError.ts` — which statically import
// the ~363 KB docs/error-patterns corpora for bundler traceability — are
// loaded only via static-literal dynamic `import(...)` when invoked).
import { lookupTokenInfoTool, handleLookupTokenInfo } from './utilities/lookupTokenInfo.js';
import { validateTransactionTool, handleValidateTransaction } from './utilities/validateTransaction.js';
import { getCurrentTimestampTool, handleGetCurrentTimestamp } from './utilities/getCurrentTimestamp.js';
import { flagReviewItemTool, handleFlagReviewItem } from './utilities/flagReviewItem.js';
import { convertAddressTool, handleConvertAddress } from './utilities/convertAddress.js';
import { validateAddressTool, handleValidateAddress } from './utilities/validateAddress.js';
import { fetchDocsTool, handleFetchDocs } from './utilities/fetchDocs.js';
import { generateUniqueIdTool, handleGenerateUniqueId } from './utilities/generateUniqueId.js';

import {
  // Components
  generateBackingAddressTool, handleGenerateBackingAddress,
  generateApprovalTool, handleGenerateApproval,
  generatePermissionsTool, handleGeneratePermissions,
  generateAliasPathTool, handleGenerateAliasPath,
  generateWrapperAddressTool, handleGenerateWrapperAddress
} from './components/index.js';

import {
  // Query tools & Collection analysis
  queryCollectionTool, handleQueryCollection,
  queryBalanceTool, handleQueryBalance,
  simulateTransactionTool, handleSimulateTransaction,
  verifyOwnershipTool, handleVerifyOwnership,
  searchTool, handleSearch,
  searchPluginsTool, handleSearchPlugins,
  analyzeCollectionTool, handleAnalyzeCollection,
  buildTransferTool, handleBuildTransfer,
  buildDynamicStoreTool, handleBuildDynamicStore,
  queryDynamicStoreTool, handleQueryDynamicStore,
  listPresetsTool, handleListPresets
} from './queries/index.js';

import {
  // Explain, unified review, claim builder
  explainCollectionTool, handleExplainCollection,
  reviewCollectionTool, handleReviewCollection,
  buildClaimTool, handleBuildClaim
} from './builders/index.js';

import {
  // Session-based per-field tools (v2)
  setStandardsTool, handleSetStandards,
  setValidTokenIdsTool, handleSetValidTokenIds,
  setDefaultBalancesTool, handleSetDefaultBalances,
  setPermissionsTool, handleSetPermissions,
  setInvariantsTool, handleSetInvariants,
  setManagerTool, handleSetManager,
  setCollectionMetadataTool, handleSetCollectionMetadata,
  setTokenMetadataTool, handleSetTokenMetadata,
  setCustomDataTool, handleSetCustomData,
  setMintEscrowCoinsTool, handleSetMintEscrowCoins,
  addApprovalTool, handleAddApproval,
  addPresetApprovalTool, handleAddPresetApproval,
  removeApprovalTool, handleRemoveApproval,
  setApprovalMetadataTool, handleSetApprovalMetadata,
  addAliasPathTool, handleAddAliasPath,
  removeAliasPathTool, handleRemoveAliasPath,
  addCosmosWrapperPathTool, handleAddCosmosWrapperPath,
  removeCosmosWrapperPathTool, handleRemoveCosmosWrapperPath,
  addTransferTool, handleAddTransfer,
  removeTransferTool, handleRemoveTransfer,
  getTransactionTool, handleGetTransaction,
  getReviewUrlTool, handleGetReviewUrl,
  resetSessionTool, handleResetSession,
  setIsArchivedTool, handleSetIsArchived
} from './session/index.js';

import { SKILL_IDS } from '../resources/skillIds.js';
import { buildPaymentRequestV2Tool, handleBuildPaymentRequestV2 } from './builders/buildPaymentRequestV2.js';
import { createHash } from 'node:crypto';
import { standardBuilderTools } from './builders/buildStandard.js';
import {
  createStandardActionTools,
  executeInstalledCli,
  getStandardActionSurfaceForTool,
  preloadStandardActionSurfaces,
  STANDARD_ACTION_TOOL_NAMES,
  STANDARD_ACTION_TOOL_NAME_SET
} from './standardActions.js';
import { z } from 'zod';
import { artifactIdentity, canonicalJson, parseIntent, verifyIntent, repairArtifact } from '../../core/intent.js';
import { getSessionBinding } from '../session/artifactBinding.js';
import { getTransaction, ensureStringNumbers } from '../session/sessionState.js';
import { toolFailure, type ToolFailure } from './errors.js';
import {
  BITBADGES_SPEC_JSON_SCHEMA,
  compileSpec,
  decompileCollection,
  diffCompileSpec,
  analyzeSimulationDiff
} from '../spec/index.js';

// Re-export session persistence helpers so external consumers (e.g.
// bitbadges-cli) can snapshot / restore session state across process
// invocations without importing a second subpath.
export { exportSession, importSession } from '../session/sessionState.js';

// Re-export the resource registry so consumers get tools + resources from one
// import. Resources are static documents (token registry, recipes, skill docs,
// error patterns, etc.) — the other half of the builder surface.
export {
  resourceRegistry,
  listResources,
  readResource,
  readResourceAsync,
  type ResourceInfo,
  type ResourceEntry,
  type ReadResourceResult
} from '../resources/registry.js';

/** Builder tool schema shape — kept loose to avoid coupling to a specific SDK version. */
export interface ToolSchema {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties?: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolCallContext {
  /** Tool names currently exposed in MCP `tools/list` for this server session. */
  listedTools?: ReadonlySet<string>;
  /** Human-readable active toolset configuration (e.g. `'core'`, `'core,standards'`, `'all'`). */
  activeToolsets?: string;
  /** Transport mode when invoked over MCP (`'local'` or `'remote'`). */
  mode?: 'local' | 'remote';
}

export interface ToolEntry {
  /** MCP-shaped schema for discovery (ListTools). */
  tool: ToolSchema;
  /** Invoke the tool. Receives raw args and optional MCP server context, and returns a structured result. */
  run: (args: any, context?: ToolCallContext) => Promise<any> | any;
  /**
   * Optional custom text serializer for MCP content blocks when used through the stdio transport.
   * Defaults to `JSON.stringify(result, null, 2)`.
   */
  formatText?: (result: any) => string;
  /**
   * Optional override deciding whether a non-throwing tool result represents
   * an MCP tool execution error (`isError: true`). Tools whose normal answers
   * carry `valid: false` (e.g. `validate_address`) or `success: false` for a
   * non-matching lookup (e.g. `diagnose_error`) override this so normal
   * results return `isError: false`.
   */
  isErrorResult?: (result: any) => boolean;
  /**
   * Single-source-of-truth capability boundary for hosted/remote HTTP MCP & AI SDK sessions.
   * Must be `false` for tools that spawn local CLI/daemon/Go binaries, access local filesystem/keyring,
   * or execute shared-heap Node `vm` code. Pure/HTTP tools set `true`.
   */
  remoteSafe?: boolean;
}

/** Helper to build a simple sync/async pass-through entry. */
function entry(
  tool: any,
  run: (args: any, context?: ToolCallContext) => any,
  formatText?: (result: any) => string,
  isErrorResult?: (result: any) => boolean,
  remoteSafe = true
): ToolEntry {
  return { tool, run, formatText, isErrorResult, remoteSafe };
}

// Inline schemas for tools that were previously defined ad-hoc in server.ts.
//
// The `get_skill_instructions` tool surface is derived from the live
// `SKILL_INSTRUCTIONS` array at module init — see backlog #0241. A previous
// hard-coded list drifted: it advertised two IDs that no longer existed and
// omitted six that did, leading agents to request nonexistent skills and miss
// curated ones (auto-mint, prediction-market, bounty, crowdfund, auction,
// product-catalog). Computing the list here means every future skill addition
// appears in the tool description automatically — no manual sync required.
const availableSkillIds = [...SKILL_IDS];
const skillIdList = availableSkillIds.join(', ');

const getSkillInstructionsTool: ToolSchema = {
  name: 'get_skill_instructions',
  description: `Get detailed instructions for a specific skill. Skills: ${skillIdList}. Decision matrices are in bitbadges://recipes/all.`,
  inputSchema: {
    type: 'object',
    properties: {
      skillId: {
        type: 'string',
        description: `Skill ID. One of: ${skillIdList}.`
      }
    },
    required: ['skillId']
  }
};

const searchKnowledgeBaseToolSchema: ToolSchema = {
  name: 'search_knowledge_base',
  description: 'Search across all BitBadges knowledge — embedded docs, learnings, recipes, error patterns, and critical rules. Returns ranked, relevant snippets. Use this before asking questions or when debugging.',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Search query — keywords, error messages, or concepts'
      },
      category: {
        type: 'string',
        enum: ['all', 'docs', 'learnings', 'recipes', 'errors', 'rules'],
        description: 'Optional category filter (default: all)'
      }
    },
    required: ['query']
  }
};

const diagnoseErrorToolSchema: ToolSchema = {
  name: 'diagnose_error',
  description: 'Diagnose BitBadges transaction errors and get suggested fixes. Pass the error message and optionally the context of what you were doing.',
  inputSchema: {
    type: 'object',
    properties: {
      error: {
        type: 'string',
        description: 'The error message or description'
      },
      context: {
        type: 'string',
        description: 'Optional context — what you were trying to do, transaction JSON snippet, etc.'
      }
    },
    required: ['error']
  }
};

const preStandardToolEntries: Record<string, ToolEntry> = {
  request_browser_review: entry({ name: 'request_browser_review', description: 'Create a pending general transaction request using the existing browser signing bridge. Returns request ID, URL, expiry and recovery instructions immediately. Human wallet signing is separate. Collection preview links alone are not transaction requests.', inputSchema: { type: 'object', properties: { artifact: { type: 'object', description: 'Explicit {messages:[{typeUrl,value}]} transaction.' }, expectedAddress: { type: 'string' }, network: { type: 'string', enum: ['mainnet', 'testnet', 'local'] }, signOnly: { type: 'boolean' }, timeoutSeconds: { type: 'integer', minimum: 60, maximum: 1800 }, review: { type: 'object', description: 'Optional version1 intent/evidence sidecar bound to artifact and signer/network.' } }, required: ['artifact', 'expectedAddress', 'network'] } }, async (args) => (await import('../../cli/utils/browser-review.js')).requestBrowserReview(args), undefined, undefined, false),
  verify_lifecycle_intent: entry({ name: 'verify_lifecycle_intent', description: 'Experimental: execute a scenario bound to the exact artifact and retain per-requirement static findings beside observed lifecycle evidence. Supplied assertions cannot prove complete intent coverage; unmatched requirements remain unverified. Read lifecycle_schema first.', inputSchema: { type: 'object', properties: { artifact: { type: 'object' }, intent: { type: 'object' }, scenario: { type: 'object' }, requiredCoverage: { type: 'array', items: { type: 'string' }, maxItems: 30 } }, required: ['artifact', 'intent', 'scenario'] } }, async (args) => (await import('../lifecycleIntent.js')).verifyLifecycleIntent(args), undefined, undefined, false),
  get_lifecycle_capabilities: entry(
    { name: 'get_lifecycle_capabilities', description: 'Discover experimental local lifecycle reference coverage for every installed standard, exclusions, and use/avoid guidance. Offline; no runner required. Not product certification.', inputSchema: { type: 'object', properties: {} } },
    async (args) => { z.object({}).strict().parse(args); return (await import('../lifecycle-catalog.js')).getLifecycleCapabilities(); },
    undefined,
    undefined,
    false
  ),
  get_lifecycle_template: entry(
    { name: 'get_lifecycle_template', description: 'Read a revision-pinned synthetic lifecycle reference and runnable input. Discover IDs with get_lifecycle_capabilities. Modified scenarios are caller-authored; references do not certify products.', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    async (args) => (await import('../lifecycle-catalog.js')).getLifecycleTemplate(z.object({ id: z.string() }).strict().parse(args).id),
    undefined,
    undefined,
    false
  ),
  run_lifecycle: entry(
    {
      name: 'run_lifecycle',
      description: 'Experimental: execute supplied assertions in isolated local module state. Not product certification. Never signs or broadcasts. Required external coverage remains unverified. Read get_lifecycle_capabilities and lifecycle_schema first.',
      inputSchema: { type: 'object', properties: { scenario: { type: 'object' }, requiredCoverage: { type: 'array', items: { type: 'string' }, maxItems: 30 } }, required: ['scenario'] }
    },
    async (args) => (await import('../lifecycle.js')).runLifecycle(z.object({ scenario: z.record(z.string(), z.unknown()), requiredCoverage: z.array(z.string().max(100)).max(30).optional() }).strict().parse(args)),
    undefined,
    undefined,
    false
  ),
  lifecycle_schema: entry(
    { name: 'lifecycle_schema', description: 'Read the installed local runner scenario schema, including assertions and time controls. Offline; requires the optional runner executable.', inputSchema: { type: 'object', properties: {} } },
    async (args) => { z.object({}).strict().parse(args); return (await import('../lifecycle.js')).getLifecycleSchema(); },
    undefined,
    undefined,
    false
  ),
  environment_diagnostics: entry(
    { name: 'environment_diagnostics', description: 'Inspect local lifecycle runner availability and configured service readiness without returning credentials or making network calls.', inputSchema: { type: 'object', properties: {} } },
    async (args) => {
      z.object({}).strict().parse(args);
      const [{ lifecycleDiagnostics }] = await Promise.all([
        import('../lifecycle.js'),
        preloadStandardActionSurfaces()
      ]);
      return {
        version: 1,
        catalogHash: getCapabilityCatalog().catalogHash,
        schemas: { lifecycle: 1 },
        offline: ['discovery', 'skills', 'build', 'static-review'],
        runner: await lifecycleDiagnostics(),
        services: { simulation: process.env.BITBADGES_API_KEY ? 'configured-not-probed' : 'credentials-required', signing: 'wallet-and-browser-required', model: 'optional-not-probed' }
      };
    },
    undefined,
    undefined,
    false
  ),
  verify_intent: entry({ name: 'verify_intent', description: 'Compare exact user requirements against an explicit artifact. Returns satisfied, violated or unverified per requirement. Static evidence never establishes lifecycle or external-service success.', inputSchema: { type: 'object', properties: { artifact: { type: 'object' }, intent: { type: 'object', description: 'Version1 requirements and unresolvedDecisions. See installed task bundles.' } }, required: ['artifact', 'intent'] } },
    (args) => { const input = z.object({ artifact: z.record(z.string(), z.unknown()), intent: z.unknown() }).strict().parse(args); return verifyIntent(input.artifact, input.intent); }),
  validate_intent: entry({ name: 'validate_intent', description: 'Validate an intent sidecar, reject contradictory constraints, and list decisions requiring clarification.', inputSchema: { type: 'object', properties: { intent: { type: 'object' } }, required: ['intent'] } },
    (args) => { const { intent } = z.object({ intent: z.unknown() }).strict().parse(args); const parsed = parseIntent(intent); return { intent: parsed, intentId: artifactIdentity(parsed), clarificationRequired: parsed.requirements.length === 0 || parsed.unresolvedDecisions.length > 0 || parsed.requirements.some(r => r.value === null || r.kind === 'unsupported') }; }),
  verify_repairs: entry({ name: 'verify_repairs', description: 'Check at most three candidate repairs against unchanged original intent. Preserve every attempted evidence revision. Unsupported requirements stop repair; never signs or submits.', inputSchema: { type: 'object', properties: { intent: { type: 'object' }, original: { type: 'object' }, candidates: { type: 'array', maxItems: 3, items: { type: 'object' } } }, required: ['intent', 'original', 'candidates'] } },
    (args) => repairArtifact(z.object({ intent: z.record(z.string(), z.unknown()), original: z.record(z.string(), z.unknown()), candidates: z.array(z.record(z.string(), z.unknown())).max(3) }).strict().parse(args))),
  ...standardBuilderTools
};

const postStandardToolEntries: Record<string, ToolEntry> = {
  list_signing_requests: {
    remoteSafe: false,
    tool: { name: 'list_signing_requests', description: 'List saved local browser request IDs. Does not sign or submit.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } } as ToolSchema,
    run: async (args: unknown) => { z.object({}).strict().parse(args); return { requestIds: (await import('../../cli/utils/signing-requests.js')).listSigningRequests() }; }
  },
  signing_request_status: {
    remoteSafe: false,
    tool: { name: 'signing_request_status', description: 'Inspect a saved browser request. With resume=true, returns the same URL only while its original listener is live. Never creates or submits another transaction; unknown outcomes require reconciliation.', inputSchema: { type: 'object', properties: { requestId: { type: 'string', pattern: '^[a-f0-9]{32}$' }, resume: { type: 'boolean' }, verify: { type: 'boolean', description: 'Verify configured chain execution and request message binding.' } }, required: ['requestId'], additionalProperties: false } } as ToolSchema,
    run: async (args: unknown) => { const input = z.object({ requestId: z.string().regex(/^[a-f0-9]{32}$/), resume: z.boolean().optional(), verify: z.boolean().optional() }).strict().parse(args); return (await import('../../cli/utils/signing-requests.js')).getSigningRequestStatus(input.requestId, input.resume, input.verify); }
  },
  get_standards: entry(
    {
      name: 'get_standards',
      description: 'Discover installed standard lifecycle support and limitations. Supply id for builders, actions, required inputs, and unsupported operations. Equivalent to bb dev standards [id]. Offline; does not evaluate live eligibility.',
      inputSchema: { type: 'object', additionalProperties: false, properties: { id: { type: 'string' } } }
    },
    async (args, context) => {
      if (args?.id !== undefined) {
        await preloadStandardActionSurfaces();
      }
      return getStandardCatalog(args.id, context);
    }
  ),
  get_capabilities: entry(
    {
      name: 'get_capabilities',
      description: 'Discover installed CLI/MCP operations without fetching full schemas. Supply id for one operation schema. Equivalent to bb dev capabilities [id].',
      inputSchema: { type: 'object', additionalProperties: false, properties: { id: { type: 'string' } } }
    },
    async (args) => {
      await preloadStandardActionSurfaces();
      return getCapabilityCatalog(args.id);
    }
  ),
  list_skills: entry(
    {
      name: 'list_skills',
      description: 'List installed canonical skill summaries. Equivalent to bb dev skills; read details with get_skill_instructions using skillId.',
      inputSchema: { type: 'object', additionalProperties: false, properties: {} }
    },
    async () => (await import('../resources/skillInstructions.js')).getAllSkillInstructions().map(({ instructions: _instructions, ...summary }) => summary)
  ),
  build_payment_request_v2: entry(buildPaymentRequestV2Tool, handleBuildPaymentRequestV2),
  // Utilities
  lookup_token_info: entry(lookupTokenInfoTool, handleLookupTokenInfo),
  validate_transaction: entry(validateTransactionTool, handleValidateTransaction),
  get_current_timestamp: entry(getCurrentTimestampTool, handleGetCurrentTimestamp),
  flag_review_item: entry(flagReviewItemTool, handleFlagReviewItem, undefined, undefined, false),

  // Components
  generate_backing_address: entry(generateBackingAddressTool, handleGenerateBackingAddress),
  generate_approval: entry(generateApprovalTool, handleGenerateApproval),
  generate_permissions: entry(generatePermissionsTool, handleGeneratePermissions),
  generate_alias_path: entry(generateAliasPathTool, handleGenerateAliasPath),

  // Skill instructions (inline)
  get_skill_instructions: entry(getSkillInstructionsTool, async (args: { skillId: string }) => {
    const { getSkillInstructions, getAllSkillInstructions } = await import('../resources/skillInstructions.js');
    const instruction = getSkillInstructions(args.skillId);
    if (instruction) return instruction;
    const allSkills = getAllSkillInstructions();
    return {
      error: `Skill "${args.skillId}" not found`,
      available: allSkills.map((s) => s.id)
    };
  }),

  // Address utilities
  convert_address: entry(convertAddressTool, handleConvertAddress),
  validate_address: entry(validateAddressTool, handleValidateAddress, undefined, (r) => r?.success === false),

  // Documentation
  fetch_docs: entry(fetchDocsTool, async (args: any, context) =>
    await handleFetchDocs(args, {
      ...context,
      getToolsets: getToolToolsets,
      isRemoteSafe: isToolRemoteSafe
    })
  ),

  // Knowledge base (bundler-safe static-literal lazy imports)
  search_knowledge_base: entry(
    searchKnowledgeBaseToolSchema,
    async (args: any) => (await import('./utilities/searchKnowledgeBase.js')).handleSearchKnowledgeBase(args)
  ),
  diagnose_error: entry(
    diagnoseErrorToolSchema,
    async (args: any) => (await import('./utilities/diagnoseError.js')).handleDiagnoseError(args),
    undefined,
    () => false
  ),

  // Query tools (require API key)
  query_collection: entry(queryCollectionTool, async (args: any) => await handleQueryCollection(args)),
  query_balance: entry(queryBalanceTool, async (args: any) => await handleQueryBalance(args)),
  simulate_transaction: entry(simulateTransactionTool, async (args: any) => await handleSimulateTransaction(args)),
  verify_ownership: entry(verifyOwnershipTool, async (args: any) => await handleVerifyOwnership(args)),
  search: entry(searchTool, async (args: any) => await handleSearch(args)),
  search_plugins: entry(searchPluginsTool, async (args: any) => await handleSearchPlugins(args)),

  // Collection analysis
  analyze_collection: entry(analyzeCollectionTool, async (args: any) => await handleAnalyzeCollection(args)),
  build_transfer: entry(buildTransferTool, async (args: any) => await handleBuildTransfer(args)),

  // Dynamic store
  build_dynamic_store: entry(buildDynamicStoreTool, handleBuildDynamicStore),
  query_dynamic_store: entry(queryDynamicStoreTool, async (args: any) => await handleQueryDynamicStore(args)),

  // Unified review (preferred)
  review_collection: entry(reviewCollectionTool, handleReviewCollection),

  // Explain / claim
  explain_collection: entry(
    explainCollectionTool,
    handleExplainCollection,
    (result: any) => (result?.success ? result.explanation : JSON.stringify(result, null, 2))
  ),
  build_claim: entry(buildClaimTool, handleBuildClaim),

  // Session-based per-field tools (v2) — process-global stateful Map (`DEFAULT_SESSION_ID = '__default__'`),
  // so all 23 stateful session mutation/read tools here (+ flag_review_item above) are strictly local-only (`remoteSafe: false`).
  set_standards: entry(setStandardsTool, handleSetStandards, undefined, undefined, false),
  set_valid_token_ids: entry(setValidTokenIdsTool, handleSetValidTokenIds, undefined, undefined, false),
  set_default_balances: entry(setDefaultBalancesTool, handleSetDefaultBalances, undefined, undefined, false),
  set_permissions: entry(setPermissionsTool, handleSetPermissions, undefined, undefined, false),
  set_invariants: entry(setInvariantsTool, handleSetInvariants, undefined, undefined, false),
  set_manager: entry(setManagerTool, handleSetManager, undefined, undefined, false),
  set_collection_metadata: entry(setCollectionMetadataTool, handleSetCollectionMetadata, undefined, undefined, false),
  set_token_metadata: entry(setTokenMetadataTool, handleSetTokenMetadata, undefined, undefined, false),
  set_custom_data: entry(setCustomDataTool, handleSetCustomData, undefined, undefined, false),
  set_mint_escrow_coins: entry(setMintEscrowCoinsTool, handleSetMintEscrowCoins, undefined, undefined, false),
  add_approval: entry(addApprovalTool, handleAddApproval, undefined, undefined, false),
  add_preset_approval: entry(addPresetApprovalTool, handleAddPresetApproval, undefined, undefined, false),
  remove_approval: entry(removeApprovalTool, handleRemoveApproval, undefined, undefined, false),
  list_presets: entry(listPresetsTool, handleListPresets),
  set_approval_metadata: entry(setApprovalMetadataTool, handleSetApprovalMetadata, undefined, undefined, false),
  add_alias_path: entry(addAliasPathTool, handleAddAliasPath, undefined, undefined, false),
  remove_alias_path: entry(removeAliasPathTool, handleRemoveAliasPath, undefined, undefined, false),
  add_cosmos_wrapper_path: entry(addCosmosWrapperPathTool, handleAddCosmosWrapperPath, undefined, undefined, false),
  remove_cosmos_wrapper_path: entry(removeCosmosWrapperPathTool, handleRemoveCosmosWrapperPath, undefined, undefined, false),
  add_transfer: entry(addTransferTool, handleAddTransfer, undefined, undefined, false),
  remove_transfer: entry(removeTransferTool, handleRemoveTransfer, undefined, undefined, false),
  get_transaction: entry(getTransactionTool, handleGetTransaction, undefined, undefined, false),
  get_review_url: entry(getReviewUrlTool, async (args: any) => await handleGetReviewUrl(args)),
  reset_session: entry(resetSessionTool, handleResetSession, undefined, undefined, false),
  // NOTE: `generate_placeholder_art` removed from the LLM tool catalog.
  // The builder agent no longer calls it — get_transaction auto-fills
  // any blank `image` field with a deterministic SVG seeded by the
  // collection name. This removes ~1 round + all the base64 echoes the
  // LLM used to propagate across set_*_metadata calls. See
  // tools/session/getTransaction.ts for the fill logic, and the
  // `_artHints` sidecar escape hatch documented there.
  set_is_archived: entry(setIsArchivedTool, handleSetIsArchived, undefined, undefined, false),
  generate_unique_id: entry(generateUniqueIdTool, handleGenerateUniqueId),
  generate_wrapper_address: entry(generateWrapperAddressTool, handleGenerateWrapperAddress),

  // BitBadgesSpec v1 compiler, decompiler, minimal-diff updater, and structured simulation diff
  compile_spec: entry(
    {
      name: 'compile_spec',
      description:
        "Compile a compact BitBadgesSpec v1 policy spec into canonical Cosmos tx JSON with auto-filled invariants and sourceMap (`ledger: 'solana'` is experimental and disabled by default).",
      inputSchema: {
        type: 'object',
        properties: {
          spec: BITBADGES_SPEC_JSON_SCHEMA,
          experimentalSolana: { type: 'boolean', description: 'Opt-in flag to allow experimental Solana compilation.' }
        },
        required: ['spec']
      }
    },
    (args: any) => {
      const res = compileSpec(
        args?.spec ?? args,
        args?.experimentalSolana !== undefined ? { experimentalSolana: Boolean(args.experimentalSolana) } : undefined
      );
      return res.ok ? res.compiled : { ok: false, diagnostics: res.diagnostics };
    },
    undefined,
    (result: any) => result?.ok === false,
    true
  ),
  decompile_collection: entry(
    {
      name: 'decompile_collection',
      description: 'Decompile a live Cosmos or Solana collection JSON into compact BitBadgesSpec v1 (preserving exotic fields in `unmapped`).',
      inputSchema: {
        type: 'object',
        properties: { collection: { type: 'object', description: 'Collection JSON or MsgUniversalUpdateCollection.' } },
        required: ['collection']
      }
    },
    (args: any) => decompileCollection(args?.collection ?? args),
    undefined,
    undefined,
    true
  ),
  diff_compile_spec: entry(
    {
      name: 'diff_compile_spec',
      description: 'Compile minimal permission-aware update messages comparing an existing live collection against a desired BitBadgesSpec v1.',
      inputSchema: {
        type: 'object',
        properties: {
          existing: { type: 'object', description: 'Existing live collection JSON with a non-zero collectionId.' },
          desired: BITBADGES_SPEC_JSON_SCHEMA,
          experimentalSolana: { type: 'boolean', description: 'Opt-in flag to allow experimental Solana compilation.' }
        },
        required: ['existing', 'desired']
      }
    },
    (args: any) => {
      const res = diffCompileSpec(
        args?.existing,
        args?.desired,
        args?.experimentalSolana !== undefined ? { experimentalSolana: Boolean(args.experimentalSolana) } : undefined
      );
      return res.ok ? res.diff : { ok: false, diagnostics: res.diagnostics };
    },
    undefined,
    (result: any) => result?.ok === false,
    true
  ),
  simulate_transaction_diff: entry(
    {
      name: 'simulate_transaction_diff',
      description:
        'Compute structured before/after semantic state diff, balance/escrow deltas, auditCollection risks, frozen permissions, and canonical verifyStandardsCompliance report.',
      inputSchema: {
        type: 'object',
        properties: {
          transaction: { type: 'object', description: 'Proposed transaction JSON ({ messages: [...] }).' },
          existingCollection: { type: 'object', description: 'Optional existing on-chain collection baseline.' },
          rawSimulation: { type: 'object', description: 'Optional raw Cosmos simulation response with events and gas_info.' }
        },
        required: ['transaction']
      }
    },
    (args: any) => analyzeSimulationDiff(args?.transaction, args?.existingCollection, args?.rawSimulation),
    undefined,
    undefined,
    true
  ),

  // Code Mode (experimental local-only sandbox + read-only DTS/API search)
  describe_sdk: entry(
    {
      name: 'describe_sdk',
      description: 'Return standalone TypeScript `.d.ts` declarations for the BitBadges Code Mode `bb` namespace (optionally filtered by symbol name or keyword).',
      inputSchema: {
        type: 'object',
        properties: { filterSymbol: { type: 'string', description: 'Optional symbol or keyword filter.' } }
      }
    },
    async (args: any) => ({ dts: (await import('../codemode/index.js')).generateCodeModeDts(args?.filterSymbol) }),
    (result: any) => (typeof result?.dts === 'string' ? result.dts : JSON.stringify(result, null, 2)),
    undefined,
    true
  ),
  search_api: entry(
    {
      name: 'search_api',
      description: 'Search BitBadges Code Mode `bb.*` symbols and registered builder tools by keyword.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search keywords.' },
          limit: { type: 'integer', minimum: 1, maximum: 50 }
        },
        required: ['query']
      }
    },
    async (args: any) => {
      const remoteOnly = args?.remoteOnly === true;
      const [{ searchCodeModeApi }] = await Promise.all([
        import('../codemode/index.js'),
        remoteOnly ? Promise.resolve() : preloadStandardActionSurfaces()
      ]);
      const extra = Object.keys(toolRegistry)
        .filter((name) => !remoteOnly || isToolRemoteSafe(name))
        .map((name) => {
          const e = toolRegistry[name];
          return { name: e.tool.name, description: e.tool.description };
        });
      return searchCodeModeApi(String(args?.query ?? ''), extra, args?.limit);
    },
    undefined,
    undefined,
    true
  ),
  run_bitbadges_script: entry(
    {
      name: 'run_bitbadges_script',
      description:
        'Experimental local-only sandboxed JavaScript execution against canonical `bb.*` helpers (`compileSpec`, `decompileCollection`, `diffCompileSpec`, `analyzeSimulationDiff`). Disabled by default unless BITBADGES_EXPERIMENTAL_CODEMODE=1. Unavailable in remote mode.',
      inputSchema: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'Synchronous JavaScript snippet using global `bb.*` and `console.*`.' },
          timeoutMs: { type: 'integer', minimum: 10, maximum: 10000 },
          maxOutputBytes: { type: 'integer', minimum: 64, maximum: 262144 }
        },
        required: ['code']
      }
    },
    async (args: any) =>
      (await import('../codemode/index.js')).runBitBadgesScript(args?.code, {
        timeoutMs: args?.timeoutMs,
        maxOutputBytes: args?.maxOutputBytes
      }),
    undefined,
    (result: any) => result?.ok === false,
    false
  )
};

const baseToolRegistry: Record<string, ToolEntry> = {
  ...preStandardToolEntries,
  ...postStandardToolEntries
};

const lazyStandardActionTools = createStandardActionTools(executeInstalledCli, () => getCapabilityCatalog().catalogHash);

const ORDERED_TOOL_NAMES: readonly string[] = [
  ...Object.keys(preStandardToolEntries),
  ...STANDARD_ACTION_TOOL_NAMES,
  ...Object.keys(postStandardToolEntries)
];

/**
 * The tool registry. Keys are builder tool names.
 *
 * The 76 `standard_*` CLI action tools are materialized lazily per surface so
 * lean/remote consumers and `listTools('core')` never eagerly import all 14
 * CLI commander command trees at module evaluation time.
 */
export const toolRegistry: Record<string, ToolEntry> = new Proxy(baseToolRegistry, {
  get(target, prop, receiver) {
    if (typeof prop === 'string' && STANDARD_ACTION_TOOL_NAME_SET.has(prop) && !Object.prototype.hasOwnProperty.call(target, prop)) {
      return lazyStandardActionTools[prop];
    }
    return Reflect.get(target, prop, receiver);
  },
  has(target, prop) {
    if (typeof prop === 'string' && STANDARD_ACTION_TOOL_NAME_SET.has(prop)) {
      return true;
    }
    return Reflect.has(target, prop);
  },
  ownKeys(target) {
    const extraKeys = Object.keys(target).filter(
      (k) => !Object.prototype.hasOwnProperty.call(preStandardToolEntries, k) && !Object.prototype.hasOwnProperty.call(postStandardToolEntries, k) && !STANDARD_ACTION_TOOL_NAME_SET.has(k)
    );
    return [...ORDERED_TOOL_NAMES, ...extraKeys];
  },
  getOwnPropertyDescriptor(target, prop) {
    if (typeof prop === 'string' && STANDARD_ACTION_TOOL_NAME_SET.has(prop) && !Object.prototype.hasOwnProperty.call(target, prop)) {
      return {
        get: () => lazyStandardActionTools[prop],
        set: (val: ToolEntry) => {
          target[prop] = val;
        },
        enumerable: true,
        configurable: true
      };
    }
    return Reflect.getOwnPropertyDescriptor(target, prop);
  },
  set(target, prop, value) {
    if (typeof prop === 'string') {
      target[prop] = value;
      return true;
    }
    return Reflect.set(target, prop, value);
  }
});

/**
 * Single-source-of-truth check deciding whether a registered tool is safe to expose
 * in hosted/remote HTTP MCP or AI SDK sessions (`entry.remoteSafe === true`).
 */
export function isToolRemoteSafe(toolName: string): boolean {
  if (STANDARD_ACTION_TOOL_NAME_SET.has(toolName)) {
    return false;
  }
  const item = Object.prototype.hasOwnProperty.call(baseToolRegistry, toolName) ? baseToolRegistry[toolName] : undefined;
  return item?.remoteSafe === true;
}

export function getStandardCatalog(id?: string, context?: ToolCallContext) {
  return describeStandards(toolRegistry, id, {
    getToolsets: getToolToolsets,
    isRemoteSafe: isToolRemoteSafe,
    ...(context?.listedTools ? { listedTools: context.listedTools } : {}),
    ...(context?.activeToolsets ? { activeToolsets: context.activeToolsets } : {}),
    ...(context?.mode ? { mode: context.mode } : {})
  });
}

export function getCapabilityCatalog(id?: string) {
  if (id !== undefined && (typeof id !== 'string' || !Object.prototype.hasOwnProperty.call(toolRegistry, id))) {
    throw new Error(`Unknown capability: ${String(id)}. Run bb dev capabilities to list installed operations.`);
  }
  const entries = Object.entries(toolRegistry).sort(([left], [right]) => left.localeCompare(right));
  const catalogHash = createHash('sha256').update(JSON.stringify(entries.map(([, entry]) => entry.tool))).digest('hex');
  return {
    schemaVersion: 1,
    catalogHash,
    primaryInterface: 'cli',
    scope: 'Shared builders, supported standard actions, and local signing-request recovery. Other CLI commands and native Cosmos commands remain discoverable with bb --help-json and bb tx --help.',
    capabilities: entries.filter(([name]) => id === undefined || name === id).map(([name, entry]) => ({
      id: name,
      description: entry.tool.description,
      cli: ['bb', 'dev', 'tools', 'call', name],
      mcp: name,
      ...(id !== undefined ? { inputSchema: entry.tool.inputSchema } : {})
    }))
  };
}

export const MCP_TOOLSET_NAMES = [
  'core',
  'build',
  'session',
  'query',
  'standards',
  'validate',
  'docs',
  'utilities',
  'signing'
] as const;

export type McpToolsetName = (typeof MCP_TOOLSET_NAMES)[number];

/**
 * Lean high-leverage `core` toolset mirroring `mcp.bitbadges.io`'s default profile.
 * Covers the full build -> validate/review/explain/simulate -> query -> docs -> signing handoff
 * workflow in 16 stateless, `remoteSafe` tools instead of dumping the full 170+ tool catalog.
 */
export const CORE_TOOL_NAMES: ReadonlySet<string> = new Set([
  'compile_spec',
  'diff_compile_spec',
  'decompile_collection',
  'validate_transaction',
  'review_collection',
  'explain_collection',
  'simulate_transaction',
  'simulate_transaction_diff',
  'query_collection',
  'query_balance',
  'search',
  'convert_address',
  'get_standards',
  'fetch_docs',
  'search_knowledge_base',
  'get_review_url'
]);

const SESSION_TOOL_NAMES = new Set([
  'list_presets',
  'get_transaction',
  'get_review_url',
  'reset_session'
]);

const QUERY_TOOL_NAMES = new Set([
  'query_collection',
  'query_balance',
  'verify_ownership',
  'search',
  'search_plugins',
  'analyze_collection',
  'query_dynamic_store',
  'lookup_token_info',
  'decompile_collection'
]);

const VALIDATE_TOOL_NAMES = new Set([
  'validate_transaction',
  'review_collection',
  'simulate_transaction',
  'simulate_transaction_diff',
  'explain_collection',
  'validate_address',
  'validate_intent',
  'verify_intent',
  'verify_repairs',
  'verify_lifecycle_intent',
  'run_lifecycle',
  'lifecycle_schema',
  'get_lifecycle_capabilities',
  'get_lifecycle_template',
  'flag_review_item'
]);

const DOCS_TOOL_NAMES = new Set([
  'list_skills',
  'get_skill_instructions',
  'fetch_docs',
  'search_knowledge_base',
  'diagnose_error',
  'get_capabilities',
  'environment_diagnostics',
  'describe_sdk',
  'search_api'
]);

const UTILITIES_TOOL_NAMES = new Set([
  'convert_address',
  'validate_address',
  'get_current_timestamp',
  'lookup_token_info',
  'generate_unique_id',
  'generate_wrapper_address',
  'generate_backing_address',
  'generate_approval',
  'generate_permissions',
  'generate_alias_path',
  'decompile_collection',
  'run_bitbadges_script'
]);

const SIGNING_TOOL_NAMES = new Set([
  'request_browser_review',
  'list_signing_requests',
  'signing_request_status',
  'get_review_url'
]);

/**
 * Return the toolset categories a registered tool belongs to. Used to filter
 * `tools/list` when `BITBADGES_MCP_TOOLSETS` is configured.
 */
export function getToolToolsets(name: string): McpToolsetName[] {
  const sets = new Set<McpToolsetName>();
  const isSession =
    name.startsWith('set_') ||
    name.startsWith('add_') ||
    name.startsWith('remove_') ||
    SESSION_TOOL_NAMES.has(name);

  if (
    name === 'get_standards' ||
    name.startsWith('standard_') ||
    Object.prototype.hasOwnProperty.call(standardBuilderTools, name) ||
    name === 'build_payment_request_v2'
  ) {
    sets.add('standards');
  }
  if (isSession) {
    sets.add('session');
    sets.add('build');
  }
  if (name.startsWith('build_') || name.startsWith('generate_') || name === 'compile_spec' || name === 'diff_compile_spec') {
    sets.add('build');
  }
  if (CORE_TOOL_NAMES.has(name)) sets.add('core');
  if (QUERY_TOOL_NAMES.has(name)) sets.add('query');
  if (VALIDATE_TOOL_NAMES.has(name)) sets.add('validate');
  if (DOCS_TOOL_NAMES.has(name)) sets.add('docs');
  if (UTILITIES_TOOL_NAMES.has(name)) sets.add('utilities');
  if (SIGNING_TOOL_NAMES.has(name)) sets.add('signing');
  return [...sets];
}

/**
 * Parse a `BITBADGES_MCP_TOOLSETS` comma-separated value. Returns `undefined`
 * (no filtering — all tools) when unset, empty, `"all"`, or `"*"`.
 */
export function parseToolsetsEnv(raw: string | readonly string[] | undefined): Set<string> | undefined {
  if (raw === undefined) return undefined;
  const items = (Array.isArray(raw) ? raw : String(raw).split(','))
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (items.length === 0 || items.includes('*') || items.includes('all')) {
    return undefined;
  }
  return new Set(items);
}

/**
 * List registered tool schemas in registry order. Optionally filtered by
 * toolset categories (or by the `BITBADGES_MCP_TOOLSETS` env var when
 * `toolsets` is omitted).
 */
export function listTools(
  toolsets?: string | readonly string[],
  options?: { remoteOnly?: boolean }
): ToolSchema[] {
  const active = parseToolsetsEnv(toolsets !== undefined ? toolsets : process.env.BITBADGES_MCP_TOOLSETS);
  const remoteOnly = options?.remoteOnly === true;
  const names = Object.keys(toolRegistry).filter((name) => {
    if (remoteOnly && !isToolRemoteSafe(name)) return false;
    if (!active) return true;
    return getToolToolsets(name).some((t) => active.has(t));
  });
  return names.map((name) => toolRegistry[name].tool);
}

export interface CallToolResult {
  /** Text representation suitable for MCP text content blocks. */
  text: string;
  /** Structured result from the handler (null on error). */
  result: any;
  /** True if the call threw. */
  isError?: boolean;
  error?: ToolFailure;
}

/**
 * Pre-flight check against `tool.inputSchema` (JSON-Schema-shaped). Catches
 * the two LLM-agent footguns that handlers were silently tolerating:
 *
 *   1. **Missing required field** — handler reads `args.foo.toString()` and
 *      crashes with "Cannot read properties of undefined". An LLM agent
 *      gets a stack trace instead of "missing required field 'foo'".
 *
 *   2. **Wrong arg key** — agent passes `tokenIds` instead of
 *      `validTokenIds`. Without `additionalProperties: false`, the handler
 *      silently treats the field as missing and proceeds; state never
 *      gets set; the agent thinks the call succeeded.
 *
 * We check JSON Schema `required` always, and optionally `additionalProperties`
 * when the tool's schema declares it `false`. Tools that DON'T set
 * `additionalProperties: false` retain their existing tolerant behavior
 * (some legitimately accept arbitrary kwargs).
 */
function preflightArgs(tool: any, args: any): { ok: true } | { ok: false; error: string } {
  const schema = tool?.inputSchema;
  if (!schema || typeof schema !== 'object') return { ok: true };
  const argsObj = args && typeof args === 'object' && !Array.isArray(args) ? args : {};

  // Required fields
  if (Array.isArray(schema.required) && schema.required.length > 0) {
    const missing: string[] = [];
    for (const key of schema.required) {
      // A property marked `allowEmpty` accepts "" as a real value rather than
      // a gap. `image` is the case that matters: the system prompt tells the
      // model to send `image: ""` when the user uploaded no art, and
      // get_transaction fills blanks with generated art. Rejecting "" made the
      // documented happy path fail on the two most-called tools with an error
      // that contradicted the prompt. Everything else still rejects "".
      const allowEmpty = schema.properties?.[key]?.allowEmpty === true;
      const value = argsObj[key];
      if (value === undefined || value === null || (value === '' && !allowEmpty)) {
        missing.push(key);
      }
    }
    if (missing.length > 0) {
      const expected = Array.isArray(schema.required) ? schema.required.join(', ') : '';
      return {
        ok: false,
        error: `Missing required field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}.${expected ? ` Expected: ${expected}` : ''}`
      };
    }
  }

  // Unknown fields (only when explicitly closed)
  if (schema.additionalProperties === false && schema.properties && typeof schema.properties === 'object') {
    const allowed = new Set(Object.keys(schema.properties));
    const unknown = Object.keys(argsObj).filter((k) => !allowed.has(k));
    if (unknown.length > 0) {
      const allowedList = [...allowed].join(', ');
      return {
        ok: false,
        error: `Unknown field${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}. Allowed: ${allowedList}.`
      };
    }
  }
  return { ok: true };
}

/**
 * Format a thrown error for tool consumers. Recognizes Zod issues and
 * renders them as `path: message` lines instead of a giant JSON dump.
 * Falls back to plain `error.message` for anything else.
 */
function formatToolError(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err);
  const e = err as any;
  // Zod errors have `issues: ZodIssue[]` with `path` + `message` per entry.
  if (Array.isArray(e.issues) && e.issues.length > 0 && e.issues[0]?.message) {
    const lines = e.issues.map((i: any) => {
      const path = Array.isArray(i.path) && i.path.length > 0 ? i.path.join('.') : '(root)';
      return `${path}: ${i.message}`;
    });
    return `Invalid input — ${e.issues.length} issue${e.issues.length > 1 ? 's' : ''}:\n  ${lines.join('\n  ')}`;
  }
  return e.message ? String(e.message) : String(err);
}

/**
 * Invoke a tool by name. Never throws — errors are captured into the result.
 */
export async function callTool(name: string, args: any, context?: ToolCallContext): Promise<CallToolResult> {
  if (STANDARD_ACTION_TOOL_NAME_SET.has(name)) {
    const surface = getStandardActionSurfaceForTool(name);
    if (surface) {
      await preloadStandardActionSurfaces([surface]);
    }
  }
  const tool = Object.prototype.hasOwnProperty.call(toolRegistry, name) ? toolRegistry[name] : undefined;
  if (!tool) {
    return { text: `Unknown tool: ${name}`, result: null, isError: true, error: toolFailure(null, 'unknown_tool') };
  }
  // Centralized pre-flight: catches missing-required and unknown-field
  // mistakes BEFORE the handler runs. Without this, handlers dereferencing
  // a missing field would crash with "Cannot read properties of undefined"
  // and agents would get a stack trace instead of a structured error.
  const pre = preflightArgs(tool.tool, args);
  if (!pre.ok) {
    return { text: `Error: ${pre.error}`, result: null, isError: true, error: { ...toolFailure(null, 'invalid_input'), issues: [{ path: '(root)', message: pre.error }] } };
  }
  try {
    let binding: ReturnType<typeof getSessionBinding> | undefined;
    const checking = name === 'validate_transaction' || name === 'simulate_transaction';
    if (checking) {
      if (args.transaction !== undefined && args.transactionJson !== undefined) throw new Error('Pass either transaction or transactionJson, never both.');
      if (args.transaction === undefined && args.transactionJson === undefined) {
        const snapshot = JSON.parse(JSON.stringify(ensureStringNumbers({ messages: getTransaction(args.sessionId, args.creatorAddress).messages })));
        binding = getSessionBinding(args.sessionId);
        args = { ...args, transaction: name === 'simulate_transaction' ? normalizeTxMessages(snapshot) : snapshot };
      } else {
        const snapshot = args.transaction !== undefined ? JSON.parse(canonicalJson(args.transaction)) : JSON.parse(args.transactionJson);
        args = { ...args, transaction: snapshot, transactionJson: undefined };
      }
    }
    let result = await tool.run(args, context);
    if (checking) {
      const artifact = args.transaction !== undefined ? args.transaction : JSON.parse(args.transactionJson);
      result = { ...result, evidenceBinding: { artifactId: artifactIdentity(artifact), ...(binding ? { sessionId: binding.sessionId, revision: binding.revision } : {}) } };
    } else if (tool.tool.inputSchema.properties?.sessionId && name !== 'reset_session') {
      result = { ...result, sessionBinding: getSessionBinding(args.sessionId) };
    }
    const text = tool.formatText ? tool.formatText(result) : JSON.stringify(result, null, 2);
    const isToolError = tool.isErrorResult
      ? tool.isErrorResult(result)
      : result?.success === false || result?.ok === false || result?.valid === false;
    return {
      text,
      result,
      ...(isToolError ? { isError: true } : tool.isErrorResult ? { isError: false } : {})
    };
  } catch (error) {
    return {
      text: `Error: ${formatToolError(error)}`,
      result: null,
      isError: true,
      error: toolFailure(error)
    };
  }
}
