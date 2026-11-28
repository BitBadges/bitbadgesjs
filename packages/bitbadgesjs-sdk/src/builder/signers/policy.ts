/**
 * Policy-Governed `AgentSigner` & `PolicyEnforcingSigner` (BB-372).
 *
 * Enforces deterministic spending & capability guardrails with exact `BigInt` arithmetic:
 * - `maxSpendPerTx`
 * - `maxSpendPer24h` (rolling 86,400,000 ms window with synchronous reservation to defeat TOCTOU races)
 * - `allowedMsgTypeUrls`
 * - `allowedCollectionIds`
 * - `allowedRecipients` (with `0x` <-> `bb1` canonical normalization)
 * - `requireHumanApprovalAbove`
 */

import { convertToBitBadgesAddress, isAddressValid } from '../../address-converter/converter.js';

export const ROLLING_24H_MS = 86_400_000;

export type BigIntLike = string | bigint;

export interface AgentTxMessage {
  typeUrl: string;
  value: Record<string, unknown>;
  /** Optional explicit spend amount in base units (non-negative integer decimal string or bigint). */
  spendAmount?: BigIntLike;
  spendDenom?: string;
  collectionId?: string;
  recipient?: string;
}

export interface HumanApprovalReceipt {
  approvedBy: string;
  approvalId: string;
  approvedAtMs: number;
}

export interface AgentSignRequest {
  messages: readonly AgentTxMessage[];
  memo?: string;
  chainId?: string;
  humanApproval?: HumanApprovalReceipt;
}

export interface AgentSignResult {
  signerAddress: string;
  signature: string;
  txHash?: string;
  signedMessages: readonly AgentTxMessage[];
  provider: string;
  signedAtMs: number;
}

export interface AgentSigner {
  readonly provider: string;
  getAddress(): Promise<string>;
  signAndBroadcast(request: AgentSignRequest): Promise<AgentSignResult>;
}

export interface AgentSignerPolicy {
  maxSpendPerTx?: BigIntLike;
  maxSpendPer24h?: BigIntLike;
  allowedMsgTypeUrls?: readonly string[];
  allowedCollectionIds?: readonly string[];
  allowedRecipients?: readonly string[];
  requireHumanApprovalAbove?: BigIntLike;
  now?: () => number;
  verifyHumanApproval?: (
    approval: HumanApprovalReceipt,
    request: AgentSignRequest,
    totalSpend: bigint
  ) => Promise<boolean> | boolean;
}

export type PolicyViolationCode =
  | 'ERR_EMPTY_MESSAGES'
  | 'ERR_INVALID_SPEND_AMOUNT'
  | 'ERR_DISALLOWED_MSG_TYPE'
  | 'ERR_DISALLOWED_COLLECTION_ID'
  | 'ERR_DISALLOWED_RECIPIENT'
  | 'ERR_MISSING_RECIPIENT'
  | 'ERR_MAX_SPEND_PER_TX_EXCEEDED'
  | 'ERR_MAX_SPEND_PER_24H_EXCEEDED'
  | 'ERR_HUMAN_APPROVAL_REQUIRED'
  | 'ERR_HUMAN_APPROVAL_INVALID';

export class AgentPolicyViolationError extends Error {
  readonly code: PolicyViolationCode;
  readonly details?: Record<string, unknown>;

  constructor(code: PolicyViolationCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AgentPolicyViolationError';
    this.code = code;
    this.details = details;
  }
}

/**
 * Strictly parse a non-negative integer BigInt from a `bigint` or decimal string.
 * Rejects negative values, floats, scientific notation, whitespace, empty strings, and unsafe numbers.
 */
export function parseNonNegativeBigInt(value: unknown, fieldName: string): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      throw new AgentPolicyViolationError(
        'ERR_INVALID_SPEND_AMOUNT',
        `${fieldName} cannot be negative (${value.toString()})`
      );
    }
    return value;
  }
  if (typeof value === 'string') {
    if (!/^[0-9]+$/.test(value)) {
      throw new AgentPolicyViolationError(
        'ERR_INVALID_SPEND_AMOUNT',
        `${fieldName} must be a non-negative integer decimal string, got "${value}"`
      );
    }
    return BigInt(value);
  }
  throw new AgentPolicyViolationError(
    'ERR_INVALID_SPEND_AMOUNT',
    `${fieldName} must be a bigint or non-negative integer decimal string`
  );
}

function normalizeRecipientAddress(addr: string): string {
  const trimmed = addr.trim();
  if (!trimmed) return '';
  if (isAddressValid(trimmed)) {
    try {
      return convertToBitBadgesAddress(trimmed).toLowerCase();
    } catch {
      return trimmed.toLowerCase();
    }
  }
  return trimmed.toLowerCase();
}

function extractEmbeddedSpend(value: Record<string, unknown>): bigint {
  let total = 0n;

  const addCoinList = (coins: unknown, label: string): void => {
    if (Array.isArray(coins)) {
      for (let i = 0; i < coins.length; i++) {
        const c = coins[i] as Record<string, unknown> | undefined;
        if (c && typeof c === 'object' && 'amount' in c && c.amount !== undefined) {
          total += parseNonNegativeBigInt(c.amount, `${label}[${i}].amount`);
        }
      }
    } else if (coins && typeof coins === 'object' && 'amount' in (coins as Record<string, unknown>)) {
      const amt = (coins as Record<string, unknown>).amount;
      if (amt !== undefined) {
        total += parseNonNegativeBigInt(amt, `${label}.amount`);
      }
    }
  };

  if ('amount' in value && value.amount !== undefined) {
    if (typeof value.amount === 'string' || typeof value.amount === 'bigint' || typeof value.amount === 'number') {
      total += parseNonNegativeBigInt(value.amount, 'value.amount');
    } else {
      addCoinList(value.amount, 'value.amount');
    }
  }

  if ('coins' in value && value.coins !== undefined) {
    addCoinList(value.coins, 'value.coins');
  }

  if (Array.isArray(value.transfers)) {
    for (let i = 0; i < value.transfers.length; i++) {
      const tr = value.transfers[i] as Record<string, unknown> | undefined;
      if (!tr || typeof tr !== 'object') continue;
      if (Array.isArray(tr.balances)) {
        for (let j = 0; j < tr.balances.length; j++) {
          const bal = tr.balances[j] as Record<string, unknown> | undefined;
          if (bal && typeof bal === 'object' && 'amount' in bal && bal.amount !== undefined) {
            total += parseNonNegativeBigInt(bal.amount, `value.transfers[${i}].balances[${j}].amount`);
          }
        }
      }
    }
  }

  // Cosmos MsgMultiSend: inspect both inputs and outputs, taking the maximum to prevent spend masking
  let multiInputs = 0n;
  let multiOutputs = 0n;
  if (Array.isArray(value.inputs)) {
    for (let i = 0; i < value.inputs.length; i++) {
      const inp = value.inputs[i] as Record<string, unknown> | undefined;
      if (inp && typeof inp === 'object' && Array.isArray(inp.coins)) {
        for (let j = 0; j < inp.coins.length; j++) {
          const c = inp.coins[j] as Record<string, unknown> | undefined;
          if (c && typeof c === 'object' && 'amount' in c && c.amount !== undefined) {
            multiInputs += parseNonNegativeBigInt(c.amount, `value.inputs[${i}].coins[${j}].amount`);
          }
        }
      }
    }
  }
  if (Array.isArray(value.outputs)) {
    for (let i = 0; i < value.outputs.length; i++) {
      const outp = value.outputs[i] as Record<string, unknown> | undefined;
      if (outp && typeof outp === 'object' && Array.isArray(outp.coins)) {
        for (let j = 0; j < outp.coins.length; j++) {
          const c = outp.coins[j] as Record<string, unknown> | undefined;
          if (c && typeof c === 'object' && 'amount' in c && c.amount !== undefined) {
            multiOutputs += parseNonNegativeBigInt(c.amount, `value.outputs[${i}].coins[${j}].amount`);
          }
        }
      }
    }
  }
  total += multiOutputs > multiInputs ? multiOutputs : multiInputs;

  return total;
}

function extractMessageSpend(msg: AgentTxMessage): bigint {
  const declared = msg.spendAmount !== undefined ? parseNonNegativeBigInt(msg.spendAmount, 'msg.spendAmount') : 0n;
  const embedded = msg.value && typeof msg.value === 'object' ? extractEmbeddedSpend(msg.value) : 0n;
  // Never let a lower declared spendAmount mask a larger embedded Cosmos/BitBadges spend
  return embedded > declared ? embedded : declared;
}

function extractMessageCollectionIds(msg: AgentTxMessage): string[] {
  const ids = new Set<string>();
  if (msg.collectionId !== undefined) {
    if (typeof msg.collectionId !== 'string' || !msg.collectionId.trim()) {
      throw new AgentPolicyViolationError('ERR_DISALLOWED_COLLECTION_ID', 'msg.collectionId must be a non-empty string');
    }
    ids.add(msg.collectionId.trim());
  }
  const v = msg.value;
  if (v && typeof v === 'object') {
    for (const key of ['collectionId', 'collection_id'] as const) {
      if (!(key in v) || v[key] === undefined) continue;
      const val = v[key];
      if (typeof val === 'string' && val.trim()) {
        ids.add(val.trim());
      } else if (typeof val === 'number' && Number.isInteger(val) && val >= 0) {
        ids.add(String(val));
      } else if (typeof val === 'bigint' && val >= 0n) {
        ids.add(val.toString());
      } else {
        throw new AgentPolicyViolationError(
          'ERR_DISALLOWED_COLLECTION_ID',
          `Malformed ${key} value cannot bypass collection allowlist`
        );
      }
    }
  }
  return Array.from(ids);
}

function extractMessageRecipients(msg: AgentTxMessage): string[] {
  const recipients = new Set<string>();
  const addStrict = (val: unknown, field: string): void => {
    if (val === undefined || val === null) return;
    if (typeof val !== 'string' || !val.trim()) {
      throw new AgentPolicyViolationError(
        'ERR_DISALLOWED_RECIPIENT',
        `Malformed recipient in ${field}`
      );
    }
    recipients.add(val.trim());
  };
  addStrict(msg.recipient, 'msg.recipient');
  const v = msg.value;
  if (v && typeof v === 'object') {
    addStrict(v.toAddress, 'value.toAddress');
    addStrict(v.to_address, 'value.to_address');
    addStrict(v.recipient, 'value.recipient');
    addStrict(v.grantee, 'value.grantee');
    if (Array.isArray(v.toAddresses)) {
      for (let i = 0; i < v.toAddresses.length; i++) addStrict(v.toAddresses[i], `value.toAddresses[${i}]`);
    }
    if (Array.isArray(v.transfers)) {
      for (let i = 0; i < v.transfers.length; i++) {
        const tr = v.transfers[i];
        if (tr && typeof tr === 'object' && Array.isArray((tr as Record<string, unknown>).toAddresses)) {
          const addrs = (tr as Record<string, unknown>).toAddresses as unknown[];
          for (let j = 0; j < addrs.length; j++) addStrict(addrs[j], `value.transfers[${i}].toAddresses[${j}]`);
        }
      }
    }
    // Cosmos MsgMultiSend outputs
    if (Array.isArray(v.outputs)) {
      for (let i = 0; i < v.outputs.length; i++) {
        const outp = v.outputs[i];
        if (outp && typeof outp === 'object') {
          addStrict((outp as Record<string, unknown>).address, `value.outputs[${i}].address`);
        }
      }
    }
  }
  return Array.from(recipients);
}

/**
 * Flatten top-level messages plus any nested `x/authz` `MsgExec` `value.msgs`
 * so wrapped inner messages cannot smuggle disallowed types, recipients, or spend.
 */
function flattenMessagesForPolicy(messages: readonly AgentTxMessage[], depth = 0): AgentTxMessage[] {
  if (depth > 8) {
    throw new AgentPolicyViolationError('ERR_DISALLOWED_MSG_TYPE', 'Nested MsgExec depth exceeds maximum allowed (8)');
  }
  const flat: AgentTxMessage[] = [];
  for (const msg of messages) {
    flat.push(msg);
    const nested = msg?.value && typeof msg.value === 'object' ? (msg.value as Record<string, unknown>).msgs : undefined;
    if (Array.isArray(nested)) {
      const subMsgs: AgentTxMessage[] = [];
      for (const item of nested) {
        if (!item || typeof item !== 'object' || typeof (item as Record<string, unknown>).typeUrl !== 'string') {
          throw new AgentPolicyViolationError(
            'ERR_DISALLOWED_MSG_TYPE',
            'Opaque or malformed nested message in MsgExec.msgs is forbidden under policy enforcement'
          );
        }
        subMsgs.push(item as AgentTxMessage);
      }
      flat.push(...flattenMessagesForPolicy(subMsgs, depth + 1));
    }
  }
  return flat;
}

function isTransferOrSendMsg(typeUrl: string): boolean {
  return /(?:MsgSend|MsgMultiSend|MsgTransferTokens|MsgTransfer|MsgGrant)/i.test(typeUrl);
}

interface SpendLedgerEntry {
  timestampMs: number;
  amount: bigint;
}

/**
 * Policy-enforcing wrapper around any `AgentSigner`.
 *
 * Snapshots all policy allowlists at construction time so external mutation cannot weaken rules,
 * uses exact `BigInt` arithmetic, and reserves rolling 24h budget synchronously before invoking
 * the underlying signer to prevent concurrent TOCTOU double-spend races.
 */
export class PolicyEnforcingSigner implements AgentSigner {
  readonly provider: string;
  private readonly inner: AgentSigner;
  private readonly maxSpendPerTx?: bigint;
  private readonly maxSpendPer24h?: bigint;
  private readonly requireHumanApprovalAbove?: bigint;
  private readonly allowedMsgTypeUrls?: ReadonlySet<string>;
  private readonly allowedCollectionIds?: ReadonlySet<string>;
  private readonly allowedRecipients?: ReadonlySet<string>;
  private readonly nowFn: () => number;
  private readonly verifyHumanApproval?: AgentSignerPolicy['verifyHumanApproval'];
  private readonly spendLedger: SpendLedgerEntry[] = [];

  constructor(inner: AgentSigner, policy: AgentSignerPolicy) {
    this.inner = inner;
    this.provider = `policy(${inner.provider})`;
    this.maxSpendPerTx =
      policy.maxSpendPerTx !== undefined ? parseNonNegativeBigInt(policy.maxSpendPerTx, 'policy.maxSpendPerTx') : undefined;
    this.maxSpendPer24h =
      policy.maxSpendPer24h !== undefined ? parseNonNegativeBigInt(policy.maxSpendPer24h, 'policy.maxSpendPer24h') : undefined;
    this.requireHumanApprovalAbove =
      policy.requireHumanApprovalAbove !== undefined
        ? parseNonNegativeBigInt(policy.requireHumanApprovalAbove, 'policy.requireHumanApprovalAbove')
        : undefined;
    this.allowedMsgTypeUrls = policy.allowedMsgTypeUrls ? new Set(policy.allowedMsgTypeUrls) : undefined;
    this.allowedCollectionIds = policy.allowedCollectionIds ? new Set(policy.allowedCollectionIds.map(String)) : undefined;
    this.allowedRecipients = policy.allowedRecipients
      ? new Set(policy.allowedRecipients.map(normalizeRecipientAddress).filter(Boolean))
      : undefined;
    this.nowFn = policy.now ?? (() => Date.now());
    this.verifyHumanApproval = policy.verifyHumanApproval;
  }

  async getAddress(): Promise<string> {
    return this.inner.getAddress();
  }

  /** Return cumulative spend recorded in the active rolling 24h window. */
  getSpentInLast24h(nowMs: number = this.nowFn()): bigint {
    this.pruneLedger(nowMs);
    return this.spendLedger.reduce((acc, entry) => acc + entry.amount, 0n);
  }

  private pruneLedger(nowMs: number): void {
    const cutoff = nowMs - ROLLING_24H_MS;
    while (this.spendLedger.length > 0 && this.spendLedger[0].timestampMs <= cutoff) {
      this.spendLedger.shift();
    }
  }

  async signAndBroadcast(request: AgentSignRequest): Promise<AgentSignResult> {
    if (!request || !Array.isArray(request.messages) || request.messages.length === 0) {
      throw new AgentPolicyViolationError('ERR_EMPTY_MESSAGES', 'Transaction request must contain at least one message');
    }

    const nowMs = this.nowFn();
    const inspectedMessages = flattenMessagesForPolicy(request.messages);
    let totalTxSpend = 0n;

    for (let i = 0; i < inspectedMessages.length; i++) {
      const msg = inspectedMessages[i];
      if (!msg || typeof msg.typeUrl !== 'string' || !msg.typeUrl.trim()) {
        throw new AgentPolicyViolationError('ERR_DISALLOWED_MSG_TYPE', `Message[${i}] has missing or invalid typeUrl`);
      }

      if (this.allowedMsgTypeUrls && !this.allowedMsgTypeUrls.has(msg.typeUrl)) {
        throw new AgentPolicyViolationError(
          'ERR_DISALLOWED_MSG_TYPE',
          `Message typeUrl "${msg.typeUrl}" is not in policy.allowedMsgTypeUrls`,
          { typeUrl: msg.typeUrl }
        );
      }

      if (this.allowedCollectionIds) {
        const colIds = extractMessageCollectionIds(msg);
        if (colIds.length === 0 && msg.typeUrl.includes('tokenization')) {
          throw new AgentPolicyViolationError(
            'ERR_DISALLOWED_COLLECTION_ID',
            `Tokenization message "${msg.typeUrl}" is missing collectionId while allowedCollectionIds is restricted`
          );
        }
        for (const colId of colIds) {
          if (!this.allowedCollectionIds.has(colId)) {
            throw new AgentPolicyViolationError(
              'ERR_DISALLOWED_COLLECTION_ID',
              `Collection ID "${colId}" is not in policy.allowedCollectionIds`,
              { collectionId: colId }
            );
          }
        }
      }

      if (this.allowedRecipients) {
        const recipients = extractMessageRecipients(msg);
        if (recipients.length === 0 && isTransferOrSendMsg(msg.typeUrl)) {
          throw new AgentPolicyViolationError(
            'ERR_MISSING_RECIPIENT',
            `Transfer message "${msg.typeUrl}" has no identifiable recipient while allowedRecipients is restricted`
          );
        }
        for (const recipient of recipients) {
          const norm = normalizeRecipientAddress(recipient);
          if (!this.allowedRecipients.has(norm)) {
            throw new AgentPolicyViolationError(
              'ERR_DISALLOWED_RECIPIENT',
              `Recipient "${recipient}" is not in policy.allowedRecipients`,
              { recipient }
            );
          }
        }
      }

      totalTxSpend += extractMessageSpend(msg);
    }

    if (this.maxSpendPerTx !== undefined && totalTxSpend > this.maxSpendPerTx) {
      throw new AgentPolicyViolationError(
        'ERR_MAX_SPEND_PER_TX_EXCEEDED',
        `Transaction spend (${totalTxSpend.toString()}) exceeds maxSpendPerTx (${this.maxSpendPerTx.toString()})`,
        { txSpend: totalTxSpend.toString(), maxSpendPerTx: this.maxSpendPerTx.toString() }
      );
    }

    if (this.requireHumanApprovalAbove !== undefined && totalTxSpend > this.requireHumanApprovalAbove) {
      const approval = request.humanApproval;
      if (!approval || !approval.approvedBy?.trim() || !approval.approvalId?.trim()) {
        throw new AgentPolicyViolationError(
          'ERR_HUMAN_APPROVAL_REQUIRED',
          `Transaction spend (${totalTxSpend.toString()}) exceeds requireHumanApprovalAbove (${this.requireHumanApprovalAbove.toString()}) and requires explicit human approval`,
          { txSpend: totalTxSpend.toString(), threshold: this.requireHumanApprovalAbove.toString() }
        );
      }
      if (this.verifyHumanApproval) {
        const ok = await this.verifyHumanApproval(approval, request, totalTxSpend);
        if (!ok) {
          throw new AgentPolicyViolationError(
            'ERR_HUMAN_APPROVAL_INVALID',
            `Human approval "${approval.approvalId}" failed verification`
          );
        }
      }
    }

    // Re-check 24h rolling window right before synchronous reservation (after any async approval check)
    const reserveNow = this.nowFn();
    this.pruneLedger(reserveNow);
    const spent24h = this.spendLedger.reduce((acc, entry) => acc + entry.amount, 0n);
    if (this.maxSpendPer24h !== undefined && spent24h + totalTxSpend > this.maxSpendPer24h) {
      throw new AgentPolicyViolationError(
        'ERR_MAX_SPEND_PER_24H_EXCEEDED',
        `Cumulative 24h spend (${(spent24h + totalTxSpend).toString()}) would exceed maxSpendPer24h (${this.maxSpendPer24h.toString()})`,
        {
          spent24h: spent24h.toString(),
          txSpend: totalTxSpend.toString(),
          maxSpendPer24h: this.maxSpendPer24h.toString()
        }
      );
    }

    // Reserve synchronously BEFORE awaiting inner signer so concurrent calls cannot race past the 24h cap
    const reservation: SpendLedgerEntry = { timestampMs: reserveNow, amount: totalTxSpend };
    this.spendLedger.push(reservation);

    try {
      return await this.inner.signAndBroadcast(request);
    } catch (err) {
      const idx = this.spendLedger.indexOf(reservation);
      if (idx !== -1) {
        this.spendLedger.splice(idx, 1);
      }
      throw err;
    }
  }
}
