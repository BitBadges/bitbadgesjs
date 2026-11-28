/**
 * Scoped Cosmos `x/authz` Grant & Revoke Builders (BB-372).
 *
 * Produces canonical `/cosmos.authz.v1beta1.MsgGrant` and `/cosmos.authz.v1beta1.MsgRevoke`
 * messages with mandatory finite future expirations and strict `BigInt` spend limits.
 */

import { convertToBitBadgesAddress, isAddressValid } from '../../address-converter/converter.js';
import { parseNonNegativeBigInt, type BigIntLike } from './policy.js';

export interface AuthzSpendCoin {
  denom: string;
  amount: BigIntLike;
}

export interface BuildScopedAuthzGrantParams {
  granter: string;
  grantee: string;
  /** Exact Cosmos Msg typeUrl to authorize (e.g. "/tokenization.MsgTransferTokens" or "/cosmos.bank.v1beta1.MsgSend"). */
  msgTypeUrl: string;
  /** Mandatory finite future expiration timestamp in epoch milliseconds. */
  expirationMs: number;
  /** Optional Cosmos bank SendAuthorization spend limits (for `/cosmos.bank.v1beta1.MsgSend`). */
  spendLimit?: readonly AuthzSpendCoin[];
  /** Optional recipient allowlist when using SendAuthorization. */
  allowList?: readonly string[];
  /** Optional reference clock in ms (defaults to `Date.now()`). */
  nowMs?: number;
}

export interface CosmosAuthzGrantMsg {
  typeUrl: '/cosmos.authz.v1beta1.MsgGrant';
  value: {
    granter: string;
    grantee: string;
    grant: {
      authorization:
        | {
            typeUrl: '/cosmos.authz.v1beta1.GenericAuthorization';
            value: { msg: string };
          }
        | {
            typeUrl: '/cosmos.bank.v1beta1.SendAuthorization';
            value: {
              spendLimit: Array<{ denom: string; amount: string }>;
              allowList: string[];
            };
          };
      expiration: string;
    };
  };
}

export interface BuildAuthzRevokeParams {
  granter: string;
  grantee: string;
  msgTypeUrl: string;
}

export interface CosmosAuthzRevokeMsg {
  typeUrl: '/cosmos.authz.v1beta1.MsgRevoke';
  value: {
    granter: string;
    grantee: string;
    msgTypeUrl: string;
  };
}

const MAX_GRANT_HORIZON_MS = 10 * 365 * 86_400_000; // 10 years finite upper bound

function normalizeCosmosAddress(addr: string, fieldName: string): string {
  if (typeof addr !== 'string' || !addr.trim()) {
    throw new Error(`${fieldName} is required`);
  }
  const trimmed = addr.trim();
  if (isAddressValid(trimmed)) {
    return convertToBitBadgesAddress(trimmed);
  }
  throw new Error(`${fieldName} must be a valid BitBadges (bb1...) or Ethereum (0x...) address`);
}

/**
 * Build a canonical scoped Cosmos `x/authz` `MsgGrant` with mandatory finite future expiration.
 */
export function buildScopedAuthzGrantMsg(params: BuildScopedAuthzGrantParams): CosmosAuthzGrantMsg {
  const granter = normalizeCosmosAddress(params.granter, 'granter');
  const grantee = normalizeCosmosAddress(params.grantee, 'grantee');
  if (granter === grantee) {
    throw new Error('granter and grantee must be distinct addresses');
  }

  if (
    typeof params.msgTypeUrl !== 'string' ||
    !params.msgTypeUrl.startsWith('/') ||
    params.msgTypeUrl.includes('*') ||
    /\s/.test(params.msgTypeUrl)
  ) {
    throw new Error('msgTypeUrl must be a specific canonical Cosmos typeUrl starting with "/" (wildcards and whitespace are forbidden)');
  }

  const nowMs = params.nowMs ?? Date.now();
  if (typeof params.expirationMs !== 'number' || !Number.isFinite(params.expirationMs)) {
    throw new Error('expirationMs must be a finite epoch millisecond timestamp');
  }
  if (params.expirationMs <= nowMs) {
    throw new Error(`Authz grant expiration (${params.expirationMs}) must be strictly in the future (> ${nowMs})`);
  }
  if (params.expirationMs - nowMs > MAX_GRANT_HORIZON_MS) {
    throw new Error('Authz grant expiration exceeds maximum allowed finite horizon (10 years)');
  }

  const expiration = new Date(params.expirationMs).toISOString();

  if (params.spendLimit && params.spendLimit.length > 0) {
    if (params.msgTypeUrl !== '/cosmos.bank.v1beta1.MsgSend') {
      throw new Error('spendLimit SendAuthorization is only valid for msgTypeUrl "/cosmos.bank.v1beta1.MsgSend"');
    }
    const spendLimit = params.spendLimit.map((coin, i) => {
      if (typeof coin.denom !== 'string' || !coin.denom.trim()) {
        throw new Error(`spendLimit[${i}].denom is required`);
      }
      const amt = parseNonNegativeBigInt(coin.amount, `spendLimit[${i}].amount`);
      if (amt <= 0n) {
        throw new Error(`spendLimit[${i}].amount must be greater than 0`);
      }
      return { denom: coin.denom.trim(), amount: amt.toString() };
    });
    const allowList = (params.allowList ?? []).map((addr, i) => normalizeCosmosAddress(addr, `allowList[${i}]`));
    return {
      typeUrl: '/cosmos.authz.v1beta1.MsgGrant',
      value: {
        granter,
        grantee,
        grant: {
          authorization: {
            typeUrl: '/cosmos.bank.v1beta1.SendAuthorization',
            value: { spendLimit, allowList }
          },
          expiration
        }
      }
    };
  }

  return {
    typeUrl: '/cosmos.authz.v1beta1.MsgGrant',
    value: {
      granter,
      grantee,
      grant: {
        authorization: {
          typeUrl: '/cosmos.authz.v1beta1.GenericAuthorization',
          value: { msg: params.msgTypeUrl }
        },
        expiration
      }
    }
  };
}

/**
 * Build a canonical Cosmos `x/authz` `MsgRevoke` message.
 */
export function buildAuthzRevokeMsg(params: BuildAuthzRevokeParams): CosmosAuthzRevokeMsg {
  const granter = normalizeCosmosAddress(params.granter, 'granter');
  const grantee = normalizeCosmosAddress(params.grantee, 'grantee');
  if (typeof params.msgTypeUrl !== 'string' || !params.msgTypeUrl.startsWith('/')) {
    throw new Error('msgTypeUrl must be a canonical Cosmos typeUrl starting with "/"');
  }
  return {
    typeUrl: '/cosmos.authz.v1beta1.MsgRevoke',
    value: {
      granter,
      grantee,
      msgTypeUrl: params.msgTypeUrl
    }
  };
}
