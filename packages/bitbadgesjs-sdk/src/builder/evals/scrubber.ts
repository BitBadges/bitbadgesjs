/**
 * Strict Telemetry & Failure Secret Scrubber (BB-364).
 *
 * Recursively redacts BIP-39 12/15/18/21/24-word mnemonics, 64-hex private keys,
 * PEM private key blocks (in strict linear O(n) time — zero ReDoS), Bearer/Basic tokens,
 * JWTs (`eyJ...`), API keys (`sk_`, `sk-`, `bb_key_`, `bb_<32-hex>`, `ghp_`, `AKIA`, etc.),
 * emails, URL credentials, and sensitive object fields while preserving shared non-circular
 * DAG references, Cosmos IBC denoms (`ibc/<64-hex>`), and safe hash/denom/provenance fields.
 */

import { wordlists } from 'ethers';

export interface ScrubReport<T> {
  scrubbed: T;
  redactionsApplied: number;
  redactedCategories: string[];
}

export interface ScrubOptions {
  /** Maximum recursion depth (default 32). */
  maxDepth?: number;
}

const BIP39_EN = wordlists.en;

function isBip39Word(word: string): boolean {
  if (!/^[a-z]{3,8}$/.test(word)) return false;
  return BIP39_EN.getWordIndex(word) >= 0;
}

const ALREADY_REDACTED_RE = /^\[REDACTED(?:_[A-Z0-9_]+)?\]$/;

function isAlreadyRedacted(val: unknown): boolean {
  return typeof val === 'string' && ALREADY_REDACTED_RE.test(val);
}

/**
 * Object field names whose 64-hex string values represent public protocol hashes,
 * Merkle tree nodes, golden-eval provenance hashes, or Cosmos denoms — NEVER private keys.
 */
const SAFE_HASH_OR_DENOM_KEY_PATTERN =
  /^(?:merkleRoot|merkle_root|txHash|tx_hash|blockHash|block_hash|transactionHash|transaction_hash|hash|denom|baseDenom|base_denom|root|leaf|aunt|caseSetSha256|catalogHash|scenarioHash|artifactId|intentId|apiKeyHash|api_key_hash|passwordHash|password_hash)$/i;

/**
 * Non-secret identifier field names that contain "key"/"token"/"secret" substrings
 * and must NOT be treated as secret fields.
 */
const NON_SECRET_KEY_EXCLUSION_PATTERN =
  /^(?:public[_-]?key|api[_-]?key[_-]?(?:id|hash|name|prefix)|key[_-]?id|token[_-]?id|token[_-]?ids|secret[_-]?id|password[_-]?hash)$/i;

const SENSITIVE_KEY_EXACT_OR_SUBSTR_PATTERN =
  /(?:private[_-]?key|priv[_-]?key|private[_-]?params|mnemonic|seed[_-]?phrase|recovery[_-]?phrase|passphrase|password|passwd|client[_-]?secret|hmac[_-]?secret|signing[_-]?key|wallet[_-]?seed|api[_-]?key|x-bb-api-key|x-auth-token|x-api-key|(?:access|refresh|auth|session|id|bearer)[_-]?token)/i;

const SENSITIVE_KEY_EXACT_PATTERN = /^(?:secret|secret[_-]?key|jwt|pwd|authorization|cookie|set-cookie)$/i;

function isSensitiveKey(key: string): boolean {
  if (NON_SECRET_KEY_EXCLUSION_PATTERN.test(key) || SAFE_HASH_OR_DENOM_KEY_PATTERN.test(key)) {
    return false;
  }
  return SENSITIVE_KEY_EXACT_PATTERN.test(key) || SENSITIVE_KEY_EXACT_OR_SUBSTR_PATTERN.test(key);
}

const PEM_LABEL_RE = /^[A-Z0-9 ]*PRIVATE KEY$/;

/**
 * Linear-time O(n) PEM private-key block redactor.
 * Avoids regex backtracking completely (CodeQL polynomial ReDoS safe).
 */
function scrubPemBlocks(input: string, record: (cat: string) => void): string {
  const BEGIN_PREFIX = '-----BEGIN ';
  const DASHES = '-----';
  if (!input.includes(BEGIN_PREFIX)) return input;

  let out = '';
  let cursor = 0;
  const missingEndLabels = new Set<string>();

  while (cursor < input.length) {
    const startIdx = input.indexOf(BEGIN_PREFIX, cursor);
    if (startIdx === -1) {
      out += input.slice(cursor);
      break;
    }

    const labelStart = startIdx + BEGIN_PREFIX.length;
    const headerEnd = input.indexOf(DASHES, labelStart);
    if (headerEnd === -1) {
      out += input.slice(cursor);
      break;
    }

    const label = input.slice(labelStart, headerEnd);
    if (!PEM_LABEL_RE.test(label)) {
      out += input.slice(cursor, labelStart);
      cursor = labelStart;
      continue;
    }

    const bodyStart = headerEnd + DASHES.length;
    if (missingEndLabels.has(label)) {
      out += input.slice(cursor, bodyStart);
      cursor = bodyStart;
      continue;
    }
    const exactEndMarker = `-----END ${label}-----`;
    const endIdx = input.indexOf(exactEndMarker, bodyStart);
    if (endIdx === -1) {
      missingEndLabels.add(label);
      // No matching END marker anywhere in the remaining input; skip re-scanning this label
      out += input.slice(cursor, bodyStart);
      cursor = bodyStart;
      continue;
    }

    out += input.slice(cursor, startIdx);
    out += '[REDACTED_PRIVATE_KEY]';
    record('pem_private_key');
    cursor = endIdx + exactEndMarker.length;
  }

  return out;
}

const URL_CREDENTIALS_RE =
  /\b((?:https?|wss?|postgres(?:ql)?|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|ftp|sftp):\/\/)([^@\s/]+)@/gi;

const JWT_RE = /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;

const AUTH_HEADER_TOKEN_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;

const API_KEY_PREFIX_RE =
  /\b(?:sk_(?:live|test|proj|ant|org)?_?[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{16,}|bb_key_[A-Za-z0-9_-]{8,}|bb_[0-9a-fA-F]{32}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|ghu_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g;

// Quoted assignments (covers JSON `"apiKey":"secret"`, `"password":"my secret phrase"`, JS `'password': 'a b c'`)
const INLINE_QUOTED_SECRET_ASSIGN_RE =
  /(["']?)\b(api[_-]?key|secret[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|mnemonic|seed[_-]?phrase|password|passwd|passphrase)\b\1(\s*[:=]\s*)(["'])([^"'\r\n]+)\4/gi;

// Unquoted assignments (`apiKey=abc123`, `password: hunter2`)
const INLINE_UNQUOTED_SECRET_ASSIGN_RE =
  /\b(api[_-]?key|secret[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|mnemonic|seed[_-]?phrase|password|passwd|passphrase)\b(\s*[:=]\s*)([^\s,'"`;}\]&]+)/gi;

const HEX_64_PRIVATE_KEY_RE = /(?<![0-9a-fA-F])(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/g;

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

/**
 * Redact contiguous sequences of 12+ valid English BIP-39 words (covering 12/15/18/21/24-word mnemonics,
 * case-insensitive and across spaces/tabs/newlines).
 */
function scrubBip39Mnemonics(input: string, record: (cat: string) => void): string {
  const parts = input.split(/([\s,]+)/);
  const wordIndices: number[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    wordIndices.push(i);
  }

  const normalizedWords = wordIndices.map((idx) => {
    const raw = parts[idx];
    return raw.replace(/^["'`([{]+|["'`)\]},.;:]+$/g, '').toLowerCase();
  });

  let i = 0;
  while (i < normalizedWords.length) {
    if (!isBip39Word(normalizedWords[i])) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < normalizedWords.length && isBip39Word(normalizedWords[j])) {
      const rawTok = parts[wordIndices[j]];
      const hasTrailingStop = /[.;!?]$/.test(rawTok);
      j += 1;
      if (hasTrailingStop) break;
    }
    const runLen = j - i;
    if (runLen >= 12) {
      record('mnemonic');
      const firstPartIdx = wordIndices[i];
      const lastPartIdx = wordIndices[j - 1];
      const leadingPunct = parts[firstPartIdx].match(/^["'`([{]+/)?.[0] ?? '';
      const trailingPunct = parts[lastPartIdx].match(/["'`)\]},.;:]+$/)?.[0] ?? '';
      parts[firstPartIdx] = `${leadingPunct}[REDACTED_MNEMONIC]${trailingPunct}`;
      for (let k = firstPartIdx + 1; k <= lastPartIdx; k += 1) {
        parts[k] = '';
      }
    }
    i = j;
  }

  return parts.join('');
}

function scrubString(input: string, record: (cat: string) => void, skipHex64 = false): string {
  let out = input;

  out = scrubPemBlocks(out, record);

  out = out.replace(URL_CREDENTIALS_RE, (match, scheme: string, creds: string) => {
    if (creds === '[REDACTED_CREDENTIALS]') return match;
    record('url_credentials');
    return `${scheme}[REDACTED_CREDENTIALS]@`;
  });

  out = out.replace(JWT_RE, () => {
    record('jwt');
    return '[REDACTED_JWT]';
  });

  out = out.replace(AUTH_HEADER_TOKEN_RE, (_m, scheme: string) => {
    record('auth_token');
    return `${scheme} [REDACTED_TOKEN]`;
  });

  out = out.replace(API_KEY_PREFIX_RE, () => {
    record('api_key');
    return '[REDACTED_API_KEY]';
  });

  out = out.replace(
    INLINE_QUOTED_SECRET_ASSIGN_RE,
    (match, keyQuote: string, key: string, sep: string, valQuote: string, val: string) => {
      if (val.startsWith('[REDACTED')) return match;
      record('inline_secret');
      return `${keyQuote}${key}${keyQuote}${sep}${valQuote}[REDACTED_SECRET]${valQuote}`;
    }
  );

  out = out.replace(INLINE_UNQUOTED_SECRET_ASSIGN_RE, (match, key: string, sep: string, val: string) => {
    if (val.startsWith('[REDACTED')) return match;
    record('inline_secret');
    return `${key}${sep}[REDACTED_SECRET]`;
  });

  if (!skipHex64) {
    out = out.replace(HEX_64_PRIVATE_KEY_RE, (match, offset: number, full: string) => {
      // NEVER redact Cosmos IBC voucher denoms (`ibc/<64-hex>`)!
      const prefix = full.slice(Math.max(0, offset - 4), offset);
      if (/^ibc\/$/i.test(prefix)) {
        return match;
      }
      record('private_key_hex');
      return '[REDACTED_PRIVATE_KEY]';
    });
  }

  out = scrubBip39Mnemonics(out, record);

  out = out.replace(EMAIL_RE, () => {
    record('email');
    return '[REDACTED_EMAIL]';
  });

  return out;
}

/**
 * Recursively scrub sensitive telemetry and return both the sanitized value and a redaction report.
 * Uses an active recursion ancestor stack so shared non-circular DAG references are preserved intact.
 */
export function scrubSensitiveTelemetryWithReport<T>(
  value: T,
  options: ScrubOptions = {}
): ScrubReport<T> {
  const maxDepth = Math.max(1, Math.floor(options.maxDepth ?? 32));
  const ancestors = new Set<object>();
  let redactionsApplied = 0;
  const categories = new Set<string>();

  const record = (cat: string): void => {
    redactionsApplied += 1;
    categories.add(cat);
  };

  function visit(val: unknown, depth: number, skipHex64 = false): unknown {
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') {
      return scrubString(val, record, skipHex64);
    }
    if (typeof val === 'number' || typeof val === 'boolean') {
      return val;
    }
    if (typeof val === 'bigint') {
      return val.toString();
    }
    if (depth > maxDepth) {
      return '[TRUNCATED_DEPTH]';
    }
    if (typeof val !== 'object') {
      return undefined;
    }
    if (ancestors.has(val)) {
      return '[CIRCULAR]';
    }

    if (val instanceof Date) {
      return val.toISOString();
    }
    if (val instanceof Error) {
      return {
        name: val.name,
        message: scrubString(val.message, record, false),
        ...(val.stack ? { stack: scrubString(val.stack, record, false) } : {})
      };
    }

    ancestors.add(val);
    try {
      if (Array.isArray(val)) {
        return val.map((item) => visit(item, depth + 1, skipHex64));
      }

      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        const scrubbedKey = scrubString(k, record, false);
        if (isSensitiveKey(k)) {
          if (v !== undefined && v !== null && v !== '' && !isAlreadyRedacted(v)) {
            record(`field:${k.toLowerCase()}`);
            out[scrubbedKey] = '[REDACTED_SECRET]';
          } else {
            out[scrubbedKey] = v;
          }
          continue;
        }
        const isSafeHashOrDenom = SAFE_HASH_OR_DENOM_KEY_PATTERN.test(k);
        out[scrubbedKey] = visit(v, depth + 1, isSafeHashOrDenom);
      }
      return out;
    } finally {
      ancestors.delete(val);
    }
  }

  const scrubbed = visit(value, 0, false) as T;
  return {
    scrubbed,
    redactionsApplied,
    redactedCategories: Array.from(categories).sort()
  };
}

/**
 * Recursively scrub sensitive telemetry (mnemonics, 64-hex private keys, JWTs, Bearer tokens,
 * API keys, emails, URL credentials, and sensitive fields) while preserving `ibc/<64-hex>`
 * Cosmos IBC denoms, safe hash/denom/provenance fields, and shared DAG structures.
 */
export function scrubSensitiveTelemetry<T>(value: T, options: ScrubOptions = {}): T {
  return scrubSensitiveTelemetryWithReport(value, options).scrubbed;
}

/**
 * Return true if the value still contains any detectable sensitive secret pattern.
 */
export function containsSensitiveTelemetry(value: unknown): boolean {
  return scrubSensitiveTelemetryWithReport(value).redactionsApplied > 0;
}
