/**
 * Multi-framework & crypto-agent SDK adapters for BitBadges (`BB-365`, `BB-371`).
 *
 * Exports:
 *  - Vercel AI SDK (`createBitBadgesAiSdkTools`)
 *  - Coinbase AgentKit (`BitBadgesActionProvider`, `bitBadgesActionProvider`)
 *  - Solana Agent Kit (`createBitBadgesSolanaPlugin`)
 *  - GOAT SDK (`BitBadgesGoatPlugin`, `bitBadgesGoatPlugin`)
 */

export {
  createBitBadgesAiSdkTools,
  jsonSchemaPropertyToZod,
  toolInputSchemaToZod,
  type AdapterMode,
  type AdapterToolResponse,
  type BitBadgesAiSdkTool,
  type CreateAiSdkToolsOptions,
  type StructuredAdapterError
} from './ai-sdk.js';

export {
  BitBadgesActionProvider,
  bitBadgesActionProvider,
  type AgentKitAction,
  type AgentKitNetwork,
  type AgentKitWalletProvider,
  type BitBadgesActionProviderOptions
} from './coinbase-agentkit.js';

export {
  EXPERIMENTAL_SOLANA_ENV_VAR,
  SOLANA_DEFAULT_COMPUTE_UNITS,
  SOLANA_MAX_COMPUTE_UNITS,
  SPL_TOKEN_2022_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  createBitBadgesSolanaPlugin,
  experimentalSolanaDisabledError,
  isExperimentalSolanaEnabled,
  type BitBadgesSolanaPlugin,
  type CreateSolanaPluginOptions,
  type SolanaPluginAction,
  type SolanaWalletAdapter
} from './solana-agent-kit.js';

export {
  BitBadgesGoatPlugin,
  bitBadgesGoatPlugin,
  type BitBadgesGoatPluginOptions,
  type GoatChain,
  type GoatPluginBase,
  type GoatToolBase,
  type GoatWalletClient
} from './goat-sdk.js';
