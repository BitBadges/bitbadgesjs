/**
 * BB-402 / MCP-402 Credential-Gated Middleware & Verification Suite (BB-366).
 */

export {
  InMemoryNonceStore,
  buildBb402SigningMessage,
  createBb402Challenge,
  createHmacSignature,
  createHmacSignatureVerifier,
  evaluateOwnershipRecords,
  createStaticOwnershipChecker,
  verifyBb402Proof,
  parseX402Header,
  encodeBb402AuthHeader,
  parseBb402ProofHeader,
  bb402ExpressMiddleware,
  verifyBb402Request,
  bb402FetchMiddleware,
  type TokenIdRange,
  type Bb402Requirement,
  type NonceRecord,
  type NonceConsumeResult,
  type NonceStore,
  type Bb402Challenge,
  type Bb402Proof,
  type Bb402SignatureVerifier,
  type OwnershipCheckParams,
  type OwnershipCheckResult,
  type OwnershipChecker,
  type StaticOwnershipRecord,
  type ParsedX402Payment,
  type X402VerificationResult,
  type X402Verifier,
  type Bb402VerifyOptions,
  type Bb402VerifyResult,
  type Bb402MiddlewareOptions,
  type ExpressLikeRequest,
  type ExpressLikeResponse,
  type ExpressLikeNext
} from './middleware.js';

export {
  withMcp402Gate,
  type McpToolResponse,
  type Mcp402CallMeta,
  type Mcp402ErrorPayload
} from './mcp402.js';
