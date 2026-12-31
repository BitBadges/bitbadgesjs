import * as fs from 'fs';
import type { Command } from 'commander';
import { getConfigBaseUrl, getConfigApiKey } from './config.js';
import { normalizeApiRootUrl, resolveTargetNetwork } from './api-client.js';
import { assertNetworkAvailable } from '../../signing/types.js';
import { emit } from './envelope.js';
import { addUnifiedNetworkOptions } from './network-options.js';

/**
 * Read JSON input from multiple sources:
 * - File path: `tx.json` or `@tx.json`
 * - Inline JSON string: `'{"messages":[...]}'`
 * - Stdin: `-`
 */
export function readJsonInput(input: string): any {
  let raw: string;

  if (input === '-') {
    raw = fs.readFileSync(0, 'utf-8');
  } else if (input.startsWith('{') || input.startsWith('[') || input.startsWith('"')) {
    // Inline JSON
    raw = input;
  } else {
    // File path (strip leading @ if present)
    const filePath = input.startsWith('@') ? input.slice(1) : input;
    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${filePath}`);
    }
    raw = fs.readFileSync(filePath, 'utf-8');
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Failed to parse JSON input. Accepts: file path, @file.json, inline JSON string, or - for stdin.');
  }
}

/**
 * Output data as an envelope-wrapped JSON payload. Thin shim over
 * `emit()` — kept here so the few `output()` callers (build.ts and the
 * existing test fakes) don't have to be touched in this sweep.
 *
 * Per #0398 there is no `--human` mode anymore: every data-emitting
 * command speaks the same envelope JSON, and humans pipe through `jq -r`
 * when they need a plain value. The previous tree-renderer is gone.
 */
export function output(data: any, options: { condensed?: boolean; outputFile?: string }): void {
  emit(data, { condensed: options.condensed, outputFile: options.outputFile });
}

/**
 * Network shorthand for `--network mainnet|local|testnet`. Maps to the
 * equivalent legacy boolean flag so existing flow inside `getApiUrl()`
 * keeps working without branching.
 */
export type NetworkName = 'mainnet' | 'local' | 'testnet';

export interface NetworkOptions {
  /** Long-form network selector — `mainnet` | `local` | `testnet`. */
  network?: NetworkName;
  /** Legacy boolean shorthand. Equivalent to `--network testnet`. */
  testnet?: boolean;
  /** Legacy boolean shorthand. Equivalent to `--network local`. */
  local?: boolean;
  /** Boolean shorthand. Equivalent to `--network mainnet`. */
  mainnet?: boolean;
  /** Custom API base URL — overrides every other selector. */
  url?: string;
  /** API key override — wins over BITBADGES_API_KEY env var and config. */
  apiKey?: string;
}

function resolveExplicitNetworkFlag(options: NetworkOptions): NetworkName | undefined {
  if (options.network) return options.network;
  if (options.local) return 'local';
  if (options.testnet) return 'testnet';
  if (options.mainnet) return 'mainnet';
  return undefined;
}

/**
 * Resolve the effective network name from flags, environment, and persisted config.
 * Matches `getApiUrl(options)` precedence:
 *   `--url` > `BITBADGES_API_URL` > `--network` > `--local` > `--testnet` > `--mainnet`
 *   > `config.url` > `config.network` > `'mainnet'`.
 */
export function resolveNetwork(options: NetworkOptions): NetworkName {
  return resolveEffectiveNetwork(options);
}

/**
 * Resolve the API URL from CLI flags and environment variables.
 *
 * Priority order (top wins):
 *   1. `--url <url>` — explicit CLI override, applies regardless of network.
 *   2. `BITBADGES_API_URL` env var — applies regardless of network.
 *      Setting this lets you point the CLI at a private proxy / staging
 *      indexer without having to invent a new `--network` value.
 *   3. `--network local` → `http://localhost:3001`
 *   4. `--network testnet` → `https://api-testnet.bitbadges.io`
 *   5. Config file (`~/.bitbadges/config.json` `url` field).
 *   6. Default production URL `https://api.bitbadges.io`.
 *
 * Note: the env var was previously only consulted for the mainnet branch,
 * which silently ignored `BITBADGES_API_URL=http://my-proxy` when the
 * caller passed `--network local`. The env var is now honored at all
 * networks so a single shell-level export reaches every command.
 */
export function getApiUrl(options: NetworkOptions): string {
  if (options.url) {
    return normalizeApiRootUrl(options.url);
  }
  if (process.env.BITBADGES_API_URL) {
    return normalizeApiRootUrl(process.env.BITBADGES_API_URL);
  }
  const explicitNetwork = resolveExplicitNetworkFlag(options);
  if (explicitNetwork) {
    // Fail fast if the resolved network is currently disabled. Override via
    // BITBADGES_TESTNET_OFFLINE=false for local dev pointing at a private chain.
    assertNetworkAvailable(explicitNetwork);
    if (explicitNetwork === 'local') {
      return 'http://localhost:3001';
    }
    if (explicitNetwork === 'testnet') {
      return 'https://api-testnet.bitbadges.io';
    }
    return 'https://api.bitbadges.io';
  }
  const configUrl = getConfigBaseUrl();
  if (configUrl) {
    // Config base URL may include /api/v0 suffix; strip it for getApiUrl callers
    return normalizeApiRootUrl(configUrl);
  }
  assertNetworkAvailable('mainnet');
  return 'https://api.bitbadges.io';
}

/**
 * Resolve the effective target network matching `getApiUrl(options)` precedence:
 *   --url > BITBADGES_API_URL > explicit network flags > config.url > config.network > mainnet
 */
export function resolveEffectiveNetwork(options: NetworkOptions, resolvedUrl?: string): NetworkName {
  return resolveTargetNetwork(options, resolvedUrl, {
    envUrlWinsOverFlags: true,
    localWinsOverTestnet: true,
  });
}

/**
 * Whether targeting the resolved network requires a BitBadges API key before
 * issuing public read / simulate requests. Local and testnet allow keyless
 * requests; mainnet requires a key.
 */
export function requiresApiKeyForNetwork(
  options: { network?: string; mainnet?: boolean; testnet?: boolean; local?: boolean; url?: string },
  resolvedUrl?: string
): boolean {
  const network = resolveEffectiveNetwork(options as NetworkOptions, resolvedUrl);
  return network === 'mainnet';
}

/**
 * Resolve the API key for a given network, strictly isolated per network so
 * mainnet keys never leak to testnet or local indexers:
 *  - mainnet: `--api-key` > `BITBADGES_API_KEY` > config `apiKey`
 *  - testnet: `--api-key` > `BITBADGES_API_KEY_TESTNET` > config `apiKeyTestnet`
 *  - local:   `--api-key` > `BITBADGES_API_KEY_LOCAL` > config `apiKeyLocal`
 */
export function getApiKeyForNetwork(options: NetworkOptions): string | undefined {
  if (options.apiKey) return options.apiKey;
  const network = resolveEffectiveNetwork(options);
  if (network === 'testnet') {
    return process.env.BITBADGES_API_KEY_TESTNET || getConfigApiKey('testnet');
  }
  if (network === 'local') {
    return process.env.BITBADGES_API_KEY_LOCAL || getConfigApiKey('local');
  }
  return process.env.BITBADGES_API_KEY || getConfigApiKey('mainnet');
}

/**
 * Add the burner/deploy-side network-selection options to a Command.
 *
 * @deprecated Use {@link addUnifiedNetworkOptions} from
 *   `./network-options.js` directly — this is a thin compatibility
 *   shim that delegates to it. Historically this helper omitted
 *   `--api-key` (burner/deploy fell back to BITBADGES_API_KEY env);
 *   the unified surface exposes it on every command so the same
 *   override style works everywhere.
 */
export function addNetworkOptions(cmd: Command): Command {
  return addUnifiedNetworkOptions(cmd);
}
