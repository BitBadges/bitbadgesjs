import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Command } from 'commander';
import { z } from 'zod';
import { loadSyncModule } from '../utils/lazyRequire.js';

interface StandardSurfaceSpec {
  parentName: string;
  actions: readonly string[];
  modulePath: string;
  exportName: string;
  /** Static-literal dynamic import so bundlers (Next.js/webpack/esbuild/Vercel) can statically trace all 14 CLI commands. */
  load: () => Promise<Command>;
}

const SURFACE_SPECS: readonly StandardSurfaceSpec[] = [
  {
    parentName: 'pay-requests',
    actions: ['list', 'show', 'status', 'pay', 'deny'],
    modulePath: '../../cli/commands/pay-requests.js',
    exportName: 'payRequestsCommand',
    load: async () => (await import('../../cli/commands/pay-requests.js')).payRequestsCommand
  },
  {
    parentName: 'subscriptions',
    actions: [
      'list',
      'status',
      'claim',
      'enable-renewal',
      'cancel',
      'subscribe',
      'upgrade',
      'downgrade',
      'add-seats',
      'grant-pull',
      'revoke-pull',
      'charge-due'
    ],
    modulePath: '../../cli/commands/subscriptions.js',
    exportName: 'subscriptionsCommand',
    load: async () => (await import('../../cli/commands/subscriptions.js')).subscriptionsCommand
  },
  {
    parentName: 'standards',
    actions: ['inspect'],
    modulePath: '../../cli/commands/standards.js',
    exportName: 'standardsCommand',
    load: async () => (await import('../../cli/commands/standards.js')).standardsCommand
  },
  {
    parentName: 'smart-tokens',
    actions: ['list', 'show', 'status', 'deposit', 'withdraw'],
    modulePath: '../../cli/commands/smart-tokens.js',
    exportName: 'smartTokensCommand',
    load: async () => (await import('../../cli/commands/smart-tokens.js')).smartTokensCommand
  },
  {
    parentName: 'vault',
    actions: ['list', 'show', 'status', 'deposit', 'withdraw', 'emergency-migrate'],
    modulePath: '../../cli/commands/vault.js',
    exportName: 'vaultCommand',
    load: async () => (await import('../../cli/commands/vault.js')).vaultCommand
  },
  {
    parentName: 'ibc-token',
    actions: ['show', 'status', 'wrap', 'unwrap'],
    modulePath: '../../cli/commands/ibc-token.js',
    exportName: 'ibcTokenCommand',
    load: async () => (await import('../../cli/commands/ibc-token.js')).ibcTokenCommand
  },
  {
    parentName: 'issuer-controlled',
    actions: ['show', 'status', 'mint', 'transfer', 'revoke', 'freeze'],
    modulePath: '../../cli/commands/issuer-controlled.js',
    exportName: 'issuerControlledCommand',
    load: async () => (await import('../../cli/commands/issuer-controlled.js')).issuerControlledCommand
  },
  {
    parentName: 'spendable-credits',
    actions: ['show', 'quote', 'purchase', 'consume'],
    modulePath: '../../cli/commands/spendable-credits.js',
    exportName: 'spendableCreditsCommand',
    load: async () => (await import('../../cli/commands/spendable-credits.js')).spendableCreditsCommand
  },
  {
    parentName: 'credit-tokens',
    actions: ['list', 'show', 'quote', 'purchase'],
    modulePath: '../../cli/commands/credit-tokens.js',
    exportName: 'creditTokensCommand',
    load: async () => (await import('../../cli/commands/credit-tokens.js')).creditTokensCommand
  },
  {
    parentName: 'products',
    actions: ['list', 'show', 'purchase'],
    modulePath: '../../cli/commands/products.js',
    exportName: 'productsCommand',
    load: async () => (await import('../../cli/commands/products.js')).productsCommand
  },
  {
    parentName: 'auctions',
    actions: ['list', 'show', 'status', 'place-bid', 'cancel-bid', 'accept-bid'],
    modulePath: '../../cli/commands/auctions.js',
    exportName: 'auctionsCommand',
    load: async () => (await import('../../cli/commands/auctions.js')).auctionsCommand
  },
  {
    parentName: 'crowdfunds',
    actions: ['list', 'show', 'status', 'contribute', 'withdraw', 'refund'],
    modulePath: '../../cli/commands/crowdfunds.js',
    exportName: 'crowdfundsCommand',
    load: async () => (await import('../../cli/commands/crowdfunds.js')).crowdfundsCommand
  },
  {
    parentName: 'bounties',
    actions: ['list', 'show', 'status', 'accept', 'deny', 'claim-refund'],
    modulePath: '../../cli/commands/bounties.js',
    exportName: 'bountiesCommand',
    load: async () => (await import('../../cli/commands/bounties.js')).bountiesCommand
  },
  {
    parentName: 'prediction-markets',
    actions: ['list', 'show', 'status', 'quote', 'buy-yes', 'buy-no', 'sell-yes', 'sell-no', 'cancel', 'deposit', 'redeem', 'resolve'],
    modulePath: '../../cli/commands/prediction-markets.js',
    exportName: 'predictionMarketsCommand',
    load: async () => (await import('../../cli/commands/prediction-markets.js')).predictionMarketsCommand
  }
];

export const STANDARD_ACTION_TOOL_NAMES: readonly string[] = SURFACE_SPECS.flatMap((spec) =>
  spec.actions.map((action) => `standard_${spec.parentName}_${action}`.replace(/-/g, '_'))
);

export const STANDARD_ACTION_TOOL_NAME_SET: ReadonlySet<string> = new Set(STANDARD_ACTION_TOOL_NAMES);

const toolNameToSurface = new Map<string, StandardSurfaceSpec>();
for (const spec of SURFACE_SPECS) {
  for (const action of spec.actions) {
    toolNameToSurface.set(`standard_${spec.parentName}_${action}`.replace(/-/g, '_'), spec);
  }
}

const allowedOptions = new Set([
  '--request-id',
  '--family',
  '--creator',
  '--from',
  '--to',
  '--tier',
  '--from-tier',
  '--to-tier',
  '--tip',
  '--approval-id',
  '--allowance-id',
  '--revoke-allowance-id',
  '--new-allowance-id',
  '--beneficiary',
  '--recipient',
  '--seats',
  '--expected-max-end-time',
  '--max-payment',
  '--start-time-ms',
  '--period-end',
  '--max-amount-per-period',
  '--charge-window-ms',
  '--grace-window-ms',
  '--valid-until-ms',
  '--max-executor-fee',
  '--v2',
  '--obligation',
  '--units',
  '--address',
  '--mine',
  '--open',
  '--amount',
  '--denom',
  '--base-units',
  '--bidder',
  '--token-id',
  '--api-credits',
  '--dry-run',
  '--token-amount',
  '--payment-amount',
  '--side',
  '--state',
  '--pair-amount',
  '--yes-amount',
  '--no-amount',
  '--yes-balance',
  '--no-balance',
  '--outcome',
  '--mainnet',
  '--testnet',
  '--local',
  '--limit',
  '--bookmark'
]);
const camelCase = (name: string) => name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
type Execute = (argv: string[]) => Promise<any>;
const executeFile = promisify(execFile);

export async function executeInstalledCli(argv: string[]) {
  let stdout: string;
  let failedProcess = false;
  try {
    ({ stdout } = await executeFile(process.env.BITBADGES_CLI_PATH || 'bitbadges-cli', argv, {
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
      env: { ...process.env, BB_QUIET: '1' }
    }));
  } catch (error) {
    failedProcess = true;
    const failed = error as { stdout?: string; code?: string | number };
    if (!failed.stdout) {
      // Only a spawn failure means the CLI is missing. A non-zero exit with no
      // JSON envelope is an input rejection (stderr is intentionally not forwarded).
      if (failed.code === 'ENOENT' || failed.code === 'EACCES')
        throw new Error(
          `bitbadges-cli is not installed or not executable (${failed.code}). Install the bitbadges package or set BITBADGES_CLI_PATH.`
        );
      throw new Error(
        `CLI rejected the input without a JSON result (often a malformed address or option value). Check each argument against bb ${argv.slice(0, 2).join(' ')} --help and retry.`
      );
    }
    stdout = failed.stdout;
  }
  let result: any;
  try {
    result = JSON.parse(stdout);
  } catch {
    throw new Error('CLI returned an invalid JSON envelope. Use the CLI from the same SDK installation.');
  }
  if (!result || typeof result.ok !== 'boolean') throw new Error('CLI returned an unsupported result envelope.');
  if (failedProcess && result.ok) throw new Error('CLI process failed before completing the action. Inspect state before continuing.');
  return result;
}

export interface StandardActionToolEntry {
  tool: {
    name: string;
    description: string;
    inputSchema: { type: 'object'; additionalProperties: false; properties: Record<string, unknown>; required: string[] };
  };
  run: (input: unknown) => Promise<any>;
  remoteSafe: false;
}

const commandCache = new Map<string, Command>();

const specByParentName = new Map<string, StandardSurfaceSpec>(
  SURFACE_SPECS.map((spec) => [spec.parentName, spec])
);

/** Return the CLI surface `parentName` (e.g. `'vault'`) that owns `toolName`, if any. */
export function getStandardActionSurfaceForTool(toolName: string): string | undefined {
  return toolNameToSurface.get(toolName)?.parentName;
}

/** True when `parentName`'s CLI Command tree has already been loaded into `commandCache`. */
export function isStandardActionSurfaceLoaded(parentName: string): boolean {
  const spec = specByParentName.get(parentName);
  return spec ? commandCache.has(spec.modulePath) : false;
}

/**
 * Asynchronously preload one or all 14 standard CLI command trees using
 * static-literal `import(...)` loaders so bundled runtimes (Next.js, webpack,
 * esbuild, Vercel) populate `commandCache` without relying on dynamic
 * `loadSyncModule` resolution.
 */
export async function preloadStandardActionSurfaces(parentNames?: readonly string[]): Promise<void> {
  const targets =
    parentNames && parentNames.length > 0
      ? parentNames.map((name) => specByParentName.get(name)).filter((s): s is StandardSurfaceSpec => Boolean(s))
      : SURFACE_SPECS;

  await Promise.all(
    targets.map(async (spec) => {
      if (commandCache.has(spec.modulePath)) return;
      const cmd = await spec.load();
      if (!cmd) throw new Error(`Missing exported CLI command "${spec.exportName}" in ${spec.modulePath}`);
      commandCache.set(spec.modulePath, cmd);
    })
  );
}

function loadSurfaceCommand(spec: StandardSurfaceSpec): Command {
  const cached = commandCache.get(spec.modulePath);
  if (cached) return cached;
  // Unbundled sync fallback for direct synchronous `toolRegistry[name]` access.
  const cjsReq = typeof module !== 'undefined' && typeof module.require === 'function' ? module.require.bind(module) : undefined;
  const dirHint = typeof __dirname === 'string' ? __dirname : undefined;
  const mod = loadSyncModule<Record<string, Command>>('builder/tools/standardActions', spec.modulePath, cjsReq, dirHint);
  const cmd = mod[spec.exportName];
  if (!cmd) throw new Error(`Missing exported CLI command "${spec.exportName}" in ${spec.modulePath}`);
  commandCache.set(spec.modulePath, cmd);
  return cmd;
}

function buildSurfaceEntries(
  spec: StandardSurfaceSpec,
  execute: Execute,
  expectedCatalogHash: () => string,
  target: Record<string, StandardActionToolEntry>
): void {
  const parent = loadSurfaceCommand(spec);
  for (const action of spec.actions) {
    const command = parent.commands.find((candidate) => candidate.name() === action);
    if (!command) throw new Error(`Missing standard CLI action: ${parent.name()} ${action}`);
    const properties: Record<string, unknown> = {};
    const validators: Record<string, z.ZodTypeAny> = {};
    const required: string[] = [];
    const options = command.options.filter((option) => allowedOptions.has(option.long || ''));
    for (const option of command.options) {
      if (option.mandatory && !options.includes(option))
        throw new Error(`Unmapped mandatory standard option: ${parent.name()} ${action} ${option.long}`);
    }
    for (const argument of command.registeredArguments) {
      if (argument.variadic) throw new Error('Variadic standard arguments require an explicit adapter.');
      const key = camelCase(argument.name());
      properties[key] = { type: 'string', minLength: 1, description: argument.description };
      validators[key] = argument.required ? z.string().min(1) : z.string().min(1).optional();
      if (argument.required) required.push(key);
    }
    for (const option of options) {
      const key = option.attributeName();
      if (validators[key]) throw new Error(`Conflicting standard input: ${key}`);
      const boolean = !option.required && !option.optional;
      properties[key] = {
        type: boolean ? 'boolean' : 'string',
        description: option.description,
        ...(option.argChoices ? { enum: option.argChoices } : {})
      };
      const validator = boolean ? z.boolean() : option.argChoices ? z.enum(option.argChoices as [string, ...string[]]) : z.string().min(1);
      validators[key] = option.mandatory ? validator : validator.optional();
      if (option.mandatory) required.push(key);
    }
    const schema = z
      .object(validators)
      .strict()
      .refine((value) => ['mainnet', 'testnet', 'local'].filter((key) => value[key] === true).length <= 1, 'Select only one network.');
    const name = `standard_${parent.name()}_${action}`.replace(/-/g, '_');
    target[name] = {
      remoteSafe: false,
      tool: {
        name,
        description: `Run bb ${parent.name()} ${action} using the matching installed CLI. Returns read-only state or an unsigned transaction proposal. Never signs or broadcasts. Business rules and units match CLI help; string amount inputs retain exact decimal text. Requires configured API access for remote reads. CLI signing, credential, endpoint, and file options are not exposed.`,
        inputSchema: { type: 'object', additionalProperties: false, properties, required }
      },
      run: async (input) => {
        const args = schema.parse(input);
        const argv = [parent.name(), action];
        for (const option of options) {
          const value = args[option.attributeName()];
          if (value === undefined || value === false) continue;
          argv.push(value === true ? option.long! : `${option.long}=${value}`);
        }
        argv.push('--');
        for (const argument of command.registeredArguments) {
          const value = args[camelCase(argument.name())];
          if (value !== undefined) argv.push(String(value));
        }
        const catalog = await execute(['dev', 'capabilities']);
        if (!catalog?.ok || catalog.data?.catalogHash !== expectedCatalogHash())
          throw new Error('CLI catalog differs from MCP. Use binaries from the same SDK installation.');
        return execute(argv);
      }
    };
  }
}

/**
 * Create the 76 `standard_*` CLI action tool entries with lazy per-surface
 * Commander loading. Accessing a single tool only loads its corresponding
 * CLI command file (1 of 14); listing keys (`Object.keys`, `in`) loads 0.
 */
export function createStandardActionTools(
  execute: Execute,
  expectedCatalogHash: () => string
): Record<string, StandardActionToolEntry> {
  const materialized: Record<string, StandardActionToolEntry> = {};
  const loadedSurfaces = new Set<string>();

  function ensureTool(name: string): StandardActionToolEntry | undefined {
    const spec = toolNameToSurface.get(name);
    if (!spec) return undefined;
    if (!loadedSurfaces.has(spec.parentName)) {
      buildSurfaceEntries(spec, execute, expectedCatalogHash, materialized);
      loadedSurfaces.add(spec.parentName);
    }
    return materialized[name];
  }

  return new Proxy(materialized, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && toolNameToSurface.has(prop)) {
        return ensureTool(prop);
      }
      return Reflect.get(target, prop, receiver);
    },
    has(target, prop) {
      if (typeof prop === 'string' && toolNameToSurface.has(prop)) {
        return true;
      }
      return Reflect.has(target, prop);
    },
    ownKeys() {
      return [...STANDARD_ACTION_TOOL_NAMES];
    },
    getOwnPropertyDescriptor(target, prop) {
      if (typeof prop === 'string' && toolNameToSurface.has(prop)) {
        if (Object.prototype.hasOwnProperty.call(target, prop)) {
          return Reflect.getOwnPropertyDescriptor(target, prop);
        }
        return {
          get: () => ensureTool(prop),
          set: (val: StandardActionToolEntry) => {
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
}
