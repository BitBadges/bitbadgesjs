/**
 * MCP-402 Credential-Gated Tool Wrapper (BB-366).
 *
 * Wraps any MCP tool handler to enforce BB-402 token ownership (or optional x402 payment)
 * and return a structured MCP-402 challenge payload when unauthorized.
 */

import {
  createBb402Challenge,
  parseX402Header,
  verifyBb402Proof,
  type Bb402Challenge,
  type Bb402MiddlewareOptions,
  type Bb402Proof,
  type Bb402VerifyResult
} from './middleware.js';

export interface McpToolResponse {
  isError?: boolean;
  content: Array<{ type: 'text'; text: string }>;
  structuredContent?: Record<string, unknown>;
}

export interface Mcp402CallMeta {
  _bb402?: Bb402Proof;
  bb402?: Bb402Proof;
  _x402?: string;
  x402?: string;
  [key: string]: unknown;
}

export interface Mcp402ErrorPayload {
  code: string;
  status: 401 | 402;
  tool: string;
  message: string;
  challenge?: Bb402Challenge;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function extractProof(args: unknown, meta?: Mcp402CallMeta): Bb402Proof | null {
  const candidate =
    (isPlainObject(args) ? args._bb402 : undefined) ?? meta?._bb402 ?? meta?.bb402;
  if (!isPlainObject(candidate)) return null;
  if (
    typeof candidate.address === 'string' &&
    typeof candidate.nonce === 'string' &&
    typeof candidate.signature === 'string'
  ) {
    return {
      address: candidate.address,
      nonce: candidate.nonce,
      signature: candidate.signature
    };
  }
  return null;
}

function extractX402(args: unknown, meta?: Mcp402CallMeta): string | null {
  const candidate = (isPlainObject(args) ? args._x402 : undefined) ?? meta?._x402 ?? meta?.x402;
  return typeof candidate === 'string' && candidate.trim().length > 0 ? candidate.trim() : null;
}

function stripGateFields<TArgs>(args: TArgs): TArgs {
  if (!isPlainObject(args)) return args;
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (k === '_bb402' || k === '_x402') continue;
    copy[k] = v;
  }
  return copy as TArgs;
}

/**
 * Wrap any MCP tool handler with a BB-402 / MCP-402 credential gate.
 *
 * When a caller invokes the wrapped tool without a valid BB-402 proof (or valid x402 fallback),
 * the wrapper returns a structured MCP error (`isError: true`) containing `status: 402` and a
 * freshly issued single-use `challenge` so the agent/client can sign and retry.
 */
export function withMcp402Gate<TArgs = Record<string, unknown>, TRes extends McpToolResponse = McpToolResponse>(
  toolName: string,
  options: Bb402MiddlewareOptions,
  handler: (
    args: TArgs,
    auth: Extract<Bb402VerifyResult, { ok: true }>
  ) => Promise<TRes> | TRes
): (args: TArgs, meta?: Mcp402CallMeta) => Promise<(TRes & { isError?: boolean }) | McpToolResponse> {
  const resource = options.requirement.resource ?? `mcp://tool/${toolName}`;

  return async (args: TArgs, meta?: Mcp402CallMeta): Promise<(TRes & { isError?: boolean }) | McpToolResponse> => {
    const proof = extractProof(args, meta);
    if (proof) {
      const verified = await verifyBb402Proof(proof, options, resource);
      if (verified.ok) {
        return handler(stripGateFields(args), verified);
      }
      const challenge =
        verified.status === 402
          ? await createBb402Challenge(options.requirement, options.nonceStore, {
              now: options.now,
              resourceOverride: resource
            })
          : undefined;
      const errPayload: Mcp402ErrorPayload = {
        code: verified.code,
        status: verified.status,
        tool: toolName,
        message: verified.message,
        ...(challenge ? { challenge } : {})
      };
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(errPayload, null, 2) }],
        structuredContent: { error: errPayload }
      };
    }

    const x402Raw = extractX402(args, meta);
    if (x402Raw && options.x402Verifier) {
      const parsed = parseX402Header(x402Raw, '_x402');
      if (parsed) {
        const res = await options.x402Verifier(parsed, { requirement: options.requirement, resource });
        if (res.valid) {
          return handler(stripGateFields(args), {
            ok: true,
            method: 'x402',
            payer: res.payer,
            receipt: res.receipt,
            payment: parsed
          });
        }
        const challenge = await createBb402Challenge(options.requirement, options.nonceStore, {
          now: options.now,
          resourceOverride: resource
        });
        const errPayload: Mcp402ErrorPayload = {
          code: 'ERR_X402_INVALID',
          status: 402,
          tool: toolName,
          message: res.reason ?? 'x402 payment verification failed',
          challenge
        };
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify(errPayload, null, 2) }],
          structuredContent: { error: errPayload }
        };
      }
    }

    const challenge = await createBb402Challenge(options.requirement, options.nonceStore, {
      now: options.now,
      resourceOverride: resource
    });
    const errPayload: Mcp402ErrorPayload = {
      code: 'ERR_MCP_402_CREDENTIAL_REQUIRED',
      status: 402,
      tool: toolName,
      message: `Tool ${toolName} requires a valid BB-402 credential for collection ${options.requirement.collectionId}`,
      challenge
    };
    return {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify(errPayload, null, 2) }],
      structuredContent: { error: errPayload }
    };
  };
}
