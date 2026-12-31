import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { assertNetworkAvailable } from '../../signing/types.js';
import { inferNetworkFromUrl } from '../../common/apiUrl.js';

export interface Config {
  apiKey?: string;
  apiKeyTestnet?: string;
  apiKeyLocal?: string;
  network?: 'mainnet' | 'testnet' | 'local';
  url?: string;
  /** ms-since-epoch when the user first ran any `bb` command and saw the
   *  policies / tab-completion banner. Used to suppress the banner on
   *  subsequent invocations. See `maybePrintFirstRunBanner()`. */
  firstRunAcknowledgedAt?: number;
}

// Resolved lazily — tests override via BITBADGES_CONFIG_DIR so they don't
// fight ts-jest's process.env / os.homedir() coupling (which doesn't
// re-read HOME inside the worker after import). Production callers leave
// the env var unset and pick up ~/.bitbadges.
export function configDir(): string {
  if (process.env.BITBADGES_CONFIG_DIR) return process.env.BITBADGES_CONFIG_DIR;
  return path.join(os.homedir(), '.bitbadges');
}
export function configPath(): string {
  return path.join(configDir(), 'config.json');
}

export const SUPPORTED_CONFIG_KEYS = ['apiKey', 'apiKeyTestnet', 'apiKeyLocal', 'network', 'url'] as const;
export type ConfigKey = (typeof SUPPORTED_CONFIG_KEYS)[number];

/**
 * Reads ~/.bitbadges/config.json. Returns empty object if not found.
 */
export function loadConfig(): Config {
  try {
    const p = configPath();
    if (!fs.existsSync(p)) return {};
    const raw = fs.readFileSync(p, 'utf-8');
    return JSON.parse(raw) as Config;
  } catch {
    return {};
  }
}

/**
 * Writes config to ~/.bitbadges/config.json. Creates directory with mode 0700
 * and writes file with mode 0600, tightening permissions on existing entries.
 */
export function saveConfig(config: Config): void {
  const dir = configDir();
  const p = configPath();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  enforceMode(dir, 0o700);
  fs.writeFileSync(p, JSON.stringify(config, null, 2) + '\n', { encoding: 'utf-8', mode: 0o600 });
  enforceMode(p, 0o600);
}

function enforceMode(p: string, expectedMode: number): void {
  if (process.platform === 'win32') return;
  try {
    const stat = fs.statSync(p);
    const mode = stat.mode & 0o777;
    if (mode !== expectedMode) {
      fs.chmodSync(p, expectedMode);
    }
  } catch {
    /* best-effort */
  }
}

/**
 * Returns the config file path.
 */
export function getConfigPath(): string {
  return configPath();
}

/**
 * Returns the configured API key for a network without leaking keys across networks.
 * Mainnet uses `config.apiKey`; testnet uses `config.apiKeyTestnet`; local uses
 * `config.apiKeyLocal`. When `network` is omitted, respects `config.network`
 * (defaulting to `'mainnet'`).
 */
export function getConfigApiKey(network?: 'mainnet' | 'testnet' | 'local'): string | undefined {
  const config = loadConfig();
  const effectiveNetwork = network ?? inferNetworkFromUrl(config.url) ?? config.network ?? 'mainnet';
  if (effectiveNetwork === 'testnet') return config.apiKeyTestnet;
  if (effectiveNetwork === 'local') return config.apiKeyLocal;
  return config.apiKey;
}

/**
 * Returns the base URL derived from config network/url settings.
 */
export function getConfigBaseUrl(): string | undefined {
  const config = loadConfig();
  if (config.url) return config.url;
  // Fail fast if the persisted network is currently disabled. Override via
  // BITBADGES_TESTNET_OFFLINE=false. We only assert when the user has actually
  // selected a network in their config — undefined means "default to mainnet".
  if (config.network) assertNetworkAvailable(config.network);
  switch (config.network) {
    case 'testnet':
      return 'https://api-testnet.bitbadges.io/api/v0';
    case 'local':
      return 'http://localhost:3001/api/v0';
    case 'mainnet':
      return 'https://api.bitbadges.io/api/v0';
    default:
      return undefined;
  }
}
