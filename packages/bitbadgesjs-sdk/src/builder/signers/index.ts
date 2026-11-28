/**
 * Policy-Governed `AgentSigner`, Signer Adapters, and Cosmos `x/authz` Grant Helpers (BB-372).
 */

export {
  PolicyEnforcingSigner,
  AgentPolicyViolationError,
  parseNonNegativeBigInt,
  ROLLING_24H_MS,
  type BigIntLike,
  type AgentTxMessage,
  type HumanApprovalReceipt,
  type AgentSignRequest,
  type AgentSignResult,
  type AgentSigner,
  type AgentSignerPolicy,
  type PolicyViolationCode
} from './policy.js';

export {
  OwsAgentSigner,
  TurnkeyAgentSigner,
  PrivyAgentSigner,
  type OwsTransport,
  type OwsAgentSignerConfig,
  type TurnkeyClient,
  type TurnkeyAgentSignerConfig,
  type PrivyWalletClient,
  type PrivyAgentSignerConfig
} from './adapters.js';

export {
  buildScopedAuthzGrantMsg,
  buildAuthzRevokeMsg,
  type AuthzSpendCoin,
  type BuildScopedAuthzGrantParams,
  type CosmosAuthzGrantMsg,
  type BuildAuthzRevokeParams,
  type CosmosAuthzRevokeMsg
} from './authz.js';
