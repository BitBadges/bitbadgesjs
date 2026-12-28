/**
 * `bitbadges-cli deploy --burner`
 *
 * Broadcasts a transaction. Today only the `--burner` path is implemented —
 * a throwaway ephemeral wallet is generated per-run, persisted to
 * `~/.bitbadges/burners/`, funded via the indexer faucet (or manually),
 * and signs exactly one create-collection tx. Collection ownership is
 * captured by the `manager` field on the msg, so the burner has no
 * lasting authority. The required `--burner` flag reserves space for
 * future deploy paths without breaking existing scripts.
 *
 * `--with-keyring --from <name>` is the chain-binary path: extract the
 * msg JSON and print the `bitbadgeschaind tx tokenization <verb>`
 * one-liner the user should run. Intentionally prints rather than spawns
 * — see `cli/utils/keyring-command.ts` for the rationale.
 *
 * Input is always JSON — either from `--msg-file <path>`, `--msg-stdin`,
 * or a positional file argument. The canonical happy path is to pipe a
 * builder's stdout straight in:
 *
 *   bitbadges-cli build subscription --interval monthly \
 *     --price 10 --denom USDC --recipient bb1... \
 *     | bitbadges-cli deploy --burner --msg-stdin \
 *         --manager bb1... --local
 */

import { Command } from 'commander';
import { spawnSync } from 'node:child_process';
import * as fs from 'fs';

import { addNetworkOptions, getApiUrl, getApiKeyForNetwork, resolveNetwork } from '../utils/io.js';
import { normalizeApiBaseUrl } from '../utils/api-client.js';
import { NETWORK_CONFIGS, type NetworkMode } from '../../signing/types.js';
import { type BurnerNetwork } from '../utils/burner.js';
import { browserBroadcast, burnerBroadcast } from '../utils/deploy-options.js';
import { buildKeyringCommand, buildKeyringMultiCommand, parseKeyringBroadcastStdout, type KeyringMultiCommandStep } from '../utils/keyring-command.js';
import {
  bindPlaceholderCollectionIdInJsonFile,
  bindPlaceholderCollectionIdInValue,
  bundleNeedsCreatedCollectionBind,
  createdCollectionIdFromEvents,
  messageCreatesCollection,
  messageReferencesPlaceholderCollection,
  PRINT_ONLY_PLACEHOLDER_ERROR
} from '../utils/bind-created-collection.js';
import {
  extractEntityFromEvents,
  extractEntityIds,
  waitForIndexer,
  type ExtractedEntity,
  type WaitForIndexerResult
} from '../utils/wait-for-indexer.js';
import { DEFAULT_FEE_DENOM } from '../utils/denom.js';

/**
 * Parse the `--wait-for-indexer` flag value. The flag is optional and may
 * appear with or without a value:
 *   absent          → undefined (no wait)
 *   --wait-for-indexer        → 30_000 (default)
 *   --wait-for-indexer 5000   → 5000
 *   --wait-for-indexer=5000   → 5000
 *
 * Commander hands us either `true` (flag with no value), a numeric
 * string, or undefined (flag absent). Anything else is a user typo and
 * we exit with code 2 rather than silently defaulting.
 */
function parseWaitFlag(raw: unknown): number | undefined {
  if (raw === undefined) return undefined;
  if (raw === true || raw === '') return 30_000;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    process.stderr.write(`Error: --wait-for-indexer expects a positive number (ms). Got: ${String(raw)}\n`);
    process.exit(2);
  }
  return Math.floor(n);
}

/**
 * Pull a tx's events from the Cosmos LCD given its hash. Used by the
 * browser path: the /sign flow returns a hash but not the event payload,
 * so we have to round-trip the LCD before we can pluck the entity id.
 * Retries briefly because the LCD is also eventually-consistent on its
 * `/cosmos/tx/v1beta1/txs/<hash>` route (block must be committed +
 * indexed).
 */
const TX_HASH_HEX_RE = /^[0-9a-fA-F]{64}$/;

function validateTxHash(txHash: string): string | undefined {
  const trimmed = txHash.trim();
  return TX_HASH_HEX_RE.test(trimmed) ? trimmed : undefined;
}

async function fetchTxEvents(nodeUrl: string, txHash: string): Promise<any[] | undefined> {
  const safeHash = validateTxHash(txHash);
  if (!safeHash) return undefined;
  const attempts = 10;
  const delayMs = 1_500;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(`${nodeUrl}/cosmos/tx/v1beta1/txs/${encodeURIComponent(safeHash)}`);
      if (res.ok) {
        const data = await res.json();
        const events = (data as any)?.tx_response?.events;
        if (Array.isArray(events)) return events;
      }
    } catch {
      /* network blip — retry */
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return undefined;
}

/**
 * Render a one-line summary of a successful indexer hit. We intentionally
 * keep this terse — the full body lives in the JSON envelope, and the
 * human-readable note on stderr is just confirmation that the entity is
 * visible.
 */
function summarizeIndexerHit(result: { entity: string; id: string; attempts: number; elapsedMs: number }): string {
  return `Indexer caught up: ${result.entity} ${result.id} visible after ${result.attempts} attempt(s) / ${result.elapsedMs}ms.`;
}

interface ChainTxResult {
  code: number;
  height: number;
  rawLog?: string;
  events: any[];
}

/**
 * Full tx-result fetcher for the `--exec` path: the LCD's
 * `/cosmos/tx/v1beta1/txs/<hash>` returns the same payload `fetchTxEvents`
 * reads, but we need `code` / `height` / `raw_log` too so the JSON envelope
 * matches what burner/browser emit.
 */
async function fetchTxResult(nodeUrl: string, txHash: string): Promise<ChainTxResult | undefined> {
  const safeHash = validateTxHash(txHash);
  if (!safeHash) return undefined;
  const attempts = 10;
  const delayMs = 1_500;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(`${nodeUrl}/cosmos/tx/v1beta1/txs/${encodeURIComponent(safeHash)}`);
      if (res.ok) {
        const data = await res.json();
        const tr = (data as any)?.tx_response;
        if (tr && (tr.txhash || tr.code !== undefined)) {
          return {
            code: Number(tr.code ?? 0),
            height: Number(tr.height ?? 0),
            rawLog: tr.raw_log,
            events: Array.isArray(tr.events) ? tr.events : []
          };
        }
      }
    } catch {
      /* network blip — retry */
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return undefined;
}

/**
 * Execute the chain binary directly without invoking an intermediate shell.
 * stdin + stderr are inherited so keyring password prompts and gas
 * estimates surface on the user's TTY; stdout is captured so we can
 * parse the txhash(es).
 */
export function execKeyringCommand(binary: string, args: string[]): { stdout: string; status: number } {
  const result = spawnSync(binary, args, {
    shell: false,
    stdio: ['inherit', 'pipe', 'inherit'],
    encoding: 'utf-8',
    timeout: 120_000
  });
  return { stdout: String(result.stdout ?? ''), status: result.status ?? 1 };
}

/**
 * Fallback tx lookup for the keyring `--exec` path: ask the same chain binary
 * that broadcast the tx (`<binary> query tx <hash>`), reusing its `--node`
 * and `--home`. A local node started per the docs has the LCD (API server)
 * disabled by default, so the LCD lookup alone reported committed txs as
 * failed and an agent that retried created a duplicate collection.
 */
export function queryTxViaBinary(
  binary: string,
  txHash: string,
  broadcastArgs: string[],
  spawnImpl: typeof spawnSync = spawnSync
): ChainTxResult | undefined {
  const pick = (flag: string): string[] => {
    const i = broadcastArgs.indexOf(flag);
    return i >= 0 && i + 1 < broadcastArgs.length ? [flag, broadcastArgs[i + 1]] : [];
  };
  const args = ['query', 'tx', txHash, '--output', 'json', ...pick('--node'), ...pick('--home')];
  try {
    const r = spawnImpl(binary, args, { shell: false, encoding: 'utf-8', timeout: 30_000 });
    if (r.status !== 0) return undefined;
    const tr = JSON.parse(String(r.stdout ?? ''));
    if (!tr || (tr.txhash === undefined && tr.code === undefined)) return undefined;
    return {
      code: Number(tr.code ?? 0),
      height: Number(tr.height ?? 0),
      rawLog: tr.raw_log,
      events: Array.isArray(tr.events) ? tr.events : []
    };
  } catch {
    return undefined;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export interface KeyringExecResult {
  txHash: string;
  result: ChainTxResult | undefined;
}

export class KeyringBindError extends Error {
  readonly meta: Record<string, unknown>;
  constructor(message: string, meta: Record<string, unknown>) {
    super(message);
    this.name = 'KeyringBindError';
    this.meta = meta;
  }
}

export async function executeKeyringMultiSteps(
  steps: KeyringMultiCommandStep[],
  deps: {
    runStep: (commandLine: string, step: KeyringMultiCommandStep) => Promise<{ hash: string; result: ChainTxResult | undefined }>;
    sleepImpl?: (ms: number) => Promise<void>;
    quiet?: boolean;
  }
): Promise<KeyringExecResult[]> {
  const sleepImpl = deps.sleepImpl ?? sleep;
  const execResults: KeyringExecResult[] = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const ran = await deps.runStep(step.commandLine, step);
    execResults.push({ txHash: ran.hash, result: ran.result });

    if ((ran.result?.code ?? -1) !== 0) {
      if (!deps.quiet) {
        process.stderr.write(
          `\n--exec: tx ${ran.hash} landed with on-chain code ${ran.result?.code ?? 'unknown'}. Stopping before any later messages.\n` +
            (ran.result?.rawLog ? `raw_log: ${ran.result.rawLog}\n` : '')
        );
      }
      break;
    }

    if (messageCreatesCollection(step.typeUrl, step.value) && i < steps.length - 1) {
      let needsBindAfterThis = false;
      for (let j = i + 1; j < steps.length; j++) {
        if (messageCreatesCollection(steps[j].typeUrl, steps[j].value)) break;
        if (messageReferencesPlaceholderCollection(steps[j].typeUrl, steps[j].value)) {
          needsBindAfterThis = true;
          break;
        }
      }
      if (needsBindAfterThis) {
        const createdId = createdCollectionIdFromEvents(ran.result?.events);
        if (!createdId) {
          throw new KeyringBindError(
            `--exec: create tx ${ran.hash} succeeded but no collection id was found in its events; refusing to broadcast later messages with collectionId "0".`,
            { path: 'keyring', mode: 'sign-and-broadcast', txHash: ran.hash, code: ran.result?.code, height: ran.result?.height }
          );
        }
        if (!deps.quiet) {
          process.stderr.write(`Create tx committed collection ${createdId}; binding it into later messages.\n`);
        }
        for (let j = i + 1; j < steps.length; j++) {
          const later = steps[j];
          // Stop at the next create so a later "0" refers to that
          // create, not this one.
          if (messageCreatesCollection(later.typeUrl, later.value)) break;
          if (!messageReferencesPlaceholderCollection(later.typeUrl, later.value)) continue;
          // Only a rewrite of the JSON-arg msg file (the file the
          // chain-binary will read) is sufficient. Positional verbs
          // bake collection id into the command line; fail closed
          // rather than leave "0" in the next command.
          let boundFile = false;
          for (const filePath of later.msgFilePaths) {
            if (bindPlaceholderCollectionIdInJsonFile(filePath, createdId)) boundFile = true;
          }
          bindPlaceholderCollectionIdInValue(later.value, createdId);
          if (!boundFile) {
            throw new KeyringBindError(
              `--exec: could not bind collection ${createdId} into later message[${j}] (${later.typeUrl}); refusing to broadcast with collectionId "0".`,
              { path: 'keyring', mode: 'sign-and-broadcast', txHash: ran.hash, collectionId: createdId }
            );
          }
        }
      }
    }

    if (i < steps.length - 1) {
      await sleepImpl(6_000);
    }
  }

  return execResults;
}

function readMsgInput(opts: { msgFile?: string; msgStdin?: boolean; input?: string }): any {
  let raw: string;
  if (opts.msgStdin) {
    raw = fs.readFileSync(0, 'utf-8');
  } else if (opts.msgFile) {
    raw = fs.readFileSync(opts.msgFile, 'utf-8');
  } else if (opts.input) {
    if (opts.input === '-') {
      raw = fs.readFileSync(0, 'utf-8');
    } else if (opts.input.startsWith('{')) {
      raw = opts.input;
    } else {
      raw = fs.readFileSync(opts.input, 'utf-8');
    }
  } else {
    // No explicit input and stdin isn't a TTY → assume piped stdin.
    if (!process.stdin.isTTY) {
      raw = fs.readFileSync(0, 'utf-8');
    } else {
      throw new Error(
        'No msg input provided. Pass one of: --msg-file <path>, --msg-stdin, a positional file arg, or pipe JSON via stdin.'
      );
    }
  }
  try {
    const parsed = JSON.parse(raw);
    // Envelope unwrap: if stdin / file is the CLI envelope shape (e.g.
    // the direct output of `bb build` post-#0398), extract the msg from
    // envelope.data. Older inputs that are already `{typeUrl, value}` or
    // `{messages: [...]}` keep working untouched.
    if (parsed && typeof parsed === 'object' && 'ok' in parsed && 'data' in parsed) {
      if (parsed.ok === false) {
        const code = parsed.error?.code ? `[${parsed.error.code}] ` : '';
        throw new Error(
          `Deploy input is an error envelope from a prior CLI step — refusing to broadcast. ${code}${parsed.error?.message ?? 'unknown error'}`
        );
      }
      return parsed.data;
    }
    return parsed;
  } catch (err: any) {
    throw new Error(`Failed to parse msg JSON: ${err?.message || err}`);
  }
}

const LONG_DESCRIPTION = `
Create a new collection using a disposable, single-use "burner" as
the signer so you can ship a collection without bringing your own wallet.

HOW IT WORKS
  The CLI generates a fresh Cosmos keypair on every run, funds it with
  a tiny bit of dust from the indexer faucet (or manually, if you
  prefer), signs exactly one create-collection tx, and walks away.
  Ownership of the new collection is captured by --manager, which MUST
  be a bb1... address you actually control. The throwaway signer has
  no lasting authority over anything.

CRITICAL — SCOPE IS CREATE-ONLY
  This command handles CREATE-COLLECTION transactions ONLY. It will
  hard-reject any other msg type before generating a wallet or
  touching the faucet.

  Do NOT use it for, and do NOT assume it can do any of:
    • Updating an existing collection (metadata, approvals, standards,
      permissions, timelines, token ids — anything)
    • Transferring tokens or balances
    • Setting or modifying approvals of any kind
    • Changing the manager, or modifying manager permissions
    • Future updates to a collection it previously created
    • Anything that requires a persistent signer identity

  The whole reason this flow works is that the collection's "manager"
  is a separate field from the "creator" (tx signer). Every future
  action on that collection has to come from the manager — i.e. YOU,
  not the burner. Once the create tx lands, the burner is
  done; the SDK does not and will not pretend otherwise.

CRITICAL — DUST ONLY, NEVER REAL FUNDS
  Hot wallets are written to disk in PLAINTEXT under
  ~/.bitbadges/burners/ (mode 0600). They exist for one purpose:
  holding just enough to pay for a single broadcast + fees. That is
  the entire security model.

  Do NOT:
    • Send meaningful amounts to these addresses
    • Reuse them as a personal wallet
    • Treat them as anything other than one-shot, fire-and-forget
    • Leave the burner directory in a shared or backed-up location
      you don't fully control

  If you accidentally funded one with more than dust, use
  \`bb burner sweep <selector> --to <your-real-address>\`
  to pull the balance back out immediately.

ADVANTAGES
  • Zero wallet setup — no keys to generate, no seed phrases to guard,
    no browser extension, no \`bitbadgeschaind keys add\`.
  • Works cleanly from agents, CI, and one-shot scripts. Non-TTY runs
    skip the picker and use a fresh wallet each time.
  • Collection ownership lives on YOUR --manager address from the
    very first block — there is no "transfer ownership" follow-up
    step to forget about, and nothing is orphaned if the CLI crashes
    mid-run (state is persisted to disk before every irreversible
    action).
  • Unified auth: fund via the indexer faucet with a single API key
    on testnet/mainnet, or manually from your own wallet if the
    faucet is too stingy.

DISADVANTAGES
  • Plaintext key storage — anyone with read access to your
    ~/.bitbadges/burners/ directory can spend whatever dust is
    left in those wallets. This is a deliberate tradeoff for
    recoverability; it is unacceptable for anything but dust.
  • CREATE ONLY. Full stop. If your flow needs to update, transfer,
    approve, or touch manager permissions, you need a real wallet.
  • Requires a funded faucet (or manual funding) to work, so it's
    not offline-capable.
  • Each run leaves a tiny on-chain footprint (a new account) that
    you can't efficiently clean up.

TYPICAL USAGE
  Pipe a builder's JSON straight in:

    bb build subscription --interval monthly \\
        --price 10 --denom USDC --recipient bb1your-payout... \\
      | bb deploy --burner --msg-stdin \\
          --manager bb1your-real-address... --local

  Or pass a file:

    bb deploy --burner --msg-file col.json \\
        --manager bb1your-real-address... --testnet

RELATED
  bb burner list                 — see every saved
  bb burner resume <selector>    — retry a paused run
  bb burner sweep  <selector>    — recover dust
  bb burner forget <selector>    — delete recovery file
`.trim();

export const deployCommand = new Command('deploy')
  .description(LONG_DESCRIPTION)
  .summary('Broadcast a msg. Pick one path: --burner (throwaway signer) or --browser (your wallet via /sign handoff).')
  .usage(' ')
  .argument('[input]', 'Msg JSON file path, "-" for stdin, or inline JSON')
  // Path selection. Exactly one of --burner / --browser must be set;
  // the action handler enforces this. Leaves room for future paths
  // (`--from <key>` for chain-binary signing, `--api-broadcast` for
  // posting a pre-signed tx) without making any of them the silent
  // default.
  .option('--burner', 'Use the throwaway burner-wallet path (CREATE-ONLY). Requires --manager.')
  .option('--browser', 'Hand off to the BitBadges /sign page in the browser; sign with your connected wallet (Keplr / MetaMask / etc.).')
  .option('--with-keyring', 'Emit the `bitbadgeschaind tx ...` one-liner to sign with a chain-binary keyring. Requires --from. Prints rather than spawns by default — pair with --exec to run the command in place.')
  .option('--exec', 'With --with-keyring: actually run the printed `bitbadgeschaind tx ...` command rather than printing it. Inherits your TTY so keyring password prompts work, captures the txhash, and emits the same JSON envelope as --burner/--browser. Multi-msg txs run sequentially (NOT atomic) — see warning at runtime.')
  .option('--from <name>', 'With --with-keyring: keyring identity to sign as (e.g. "alice"). Maps to the binary\'s --from flag.')
  .option('--binary <name>', 'With --with-keyring: chain binary name on PATH', 'bitbadgeschaind')
  .option('--keyring-backend <backend>', 'With --with-keyring: keyring backend (os | file | test | pass | kwallet)', 'os')
  .option('--keyring-dir <dir>', 'With --with-keyring: custom keyring directory passthrough (--keyring-dir)')
  .option('--home <dir>', 'With --with-keyring: chain binary home directory passthrough (--home)')
  .option('--gas-adjustment <n>', 'With --with-keyring: gas-adjustment passthrough', '1.3')
  .option('--frontend-url <url>', 'With --browser: override the frontend base URL (defaults vary by network).')
  .option('--no-open', 'With --browser: print the sign URL to stderr instead of auto-launching the browser.')
  .option('--timeout <seconds>', 'With --browser: how long to wait for the wallet to confirm (default 300, max 1800).')
  .option('--port <n>', 'With --browser: pin the loopback listener port (default: random). Use this for SSH-forwarded dev setups.')
  .option('--expected-address <addr>', 'With --browser: bb1.../0x... that the connected wallet must match. Defaults to --manager.')
  .option('--sign-only', 'With --browser: have the wallet SIGN the tx but not broadcast. Returns the signed tx bytes to the CLI so the caller can broadcast on its own (retry, batch, custodial submit). Result lands in stdout JSON as `signedTx`.')
  .option('--msg-file <path>', 'Read msg JSON from a file')
  .option('--msg-stdin', 'Read msg JSON from stdin')
  .option('--manager <address>', 'Address that will own the created collection (bb1...). Required for --burner; recommended for --browser.')
  .option('--fund <mode>', 'With --burner: funding source for the burner (faucet | manual)', 'faucet')
  .option('--fee <amount>', 'Fee in ubadge (0 = estimate automatically at 10ubadge/gas)', '0')
  .option('--fee-denom <symbol|denom>', 'Fee denom: BADGE or ubadge', DEFAULT_FEE_DENOM)
  .option('--gas <number>', 'Gas limit', '400000')
  .option('--new', 'With --burner: skip the picker and always create a fresh burner')
  .option('--reuse <selector>', 'With --burner: reuse a specific saved burner by address or recovery file path')
  .option('--non-interactive', 'With --burner: never prompt; on any prompt point, save state and exit for later resume. Also forced when stdout is not a TTY.')
  .option('--poll-timeout <seconds>', 'With --burner: seconds to wait for funding to land before prompting/exiting', '60')
  .option(
    '--wait-for-indexer [timeout-ms]',
    'After broadcast: poll the indexer until the created entity (collection / dynamic store) is visible, or until [timeout-ms] elapses (default 30000ms). Skipped when the tx has no recognizable entity id.'
  )
  .option('--dry-run', 'Simulate the tx and print expected gas + balance changes; never broadcast. (Distinct from `bb build --simulate`, which augments build output but does not broadcast either way.)')
  // --message + --gen-payload: absorbed modes from the v1 standalone
  // `sign-with-browser` and `gen-tx-payload` commands (#0399). The former
  // hands an arbitrary message to a browser wallet for personal-sign;
  // the latter produces a signable tx payload from a msg JSON without
  // signing or broadcasting. Both stay registered as deprecated
  // top-level aliases for one release.
  .option('--message <text>', 'With --browser: hand this message to the wallet for personal sign (no tx). Use with --message-file or a stdin pipe for long messages.')
  .option('--message-file <path>', 'With --browser --message: read the message text from a file ("-" for stdin)')
  .option('--gen-payload', 'Produce a signable tx payload (signDirect / legacyAmino / evmTx) without signing or broadcasting. Output mirrors createTransactionPayload() — pipe into any external signer (ethers, viem, hardware).')
  // gen-payload-specific knobs. Mostly mirror gen-tx-payload's surface;
  // duplication is intentional — keeps `deploy --gen-payload` self-contained
  // and discoverable from one --help.
  .option('--evm-from <0x...>', 'With --gen-payload: use this EVM address for the evmTx payload alongside a bb1 sender. Implies --with-evm-tx.')
  .option('--with-evm-tx', 'With --gen-payload: force-emit the evmTx precompile call alongside Cosmos payloads.')
  .option('--public-key <b64>', 'With --gen-payload: base64 compressed pubkey. Required if --no-fetch or account not yet on-chain.')
  .option('--pubkey-type <type>', 'With --gen-payload: secp256k1 (sha256 signBytes) or ethsecp256k1 / eth_secp256k1 (keccak256). Default: secp256k1, or the indexer account pubKeyType.')
  .option('--account-number <n>', 'With --gen-payload: override account number (skip indexer round-trip).')
  .option('--sequence <n>', 'With --gen-payload: override sequence (skip indexer round-trip).')
  .option('--chain-id <id>', 'With --with-keyring or --gen-payload: Cosmos chain ID override (default per network).')
  .option('--memo <text>', 'With --gen-payload: optional tx memo', '')
  .option('--no-fetch', 'With --gen-payload: skip the indexer account-info round-trip; require --account-number, --sequence, and --public-key.');
addNetworkOptions(deployCommand);
deployCommand.action(async (input: string | undefined, opts: any) => {
  // 0a. --gen-payload mode (absorbed from v1 `gen-tx-payload`) — produce
  // a fully-populated signable tx payload from a msg JSON and exit. No
  // wallet, no broadcast. Forwards to the gen-tx-payload action below so
  // the implementation stays in one place.
  if (opts.genPayload) {
    if (opts.burner || opts.browser || opts.withKeyring) {
      process.stderr.write('Error: --gen-payload does not sign or broadcast; cannot combine with --burner / --browser / --with-keyring.\n');
      process.exit(2);
    }
    if (!opts.from) {
      process.stderr.write('Error: --gen-payload requires --from <address>. Pass a bb1.../0x... signer; account info is auto-fetched from the indexer.\n');
      process.exit(2);
    }
    const { runGenPayload } = await import('./gen-tx-payload.js');
    await runGenPayload(input, opts);
    return;
  }

  // 0b. --browser --message mode (absorbed from v1 `sign-with-browser`)
  // — hand an arbitrary message to a connected wallet for personal-sign
  // and return the signature/address as JSON. No tx, no chain side-effect.
  if (opts.message || opts.messageFile) {
    if (!opts.browser) {
      process.stderr.write('Error: --message / --message-file require --browser. Personal-sign is the browser-bridge path.\n');
      process.exit(2);
    }
    if (opts.burner || opts.withKeyring) {
      process.stderr.write('Error: --message combined with --browser is mutually exclusive with --burner / --with-keyring.\n');
      process.exit(2);
    }
    const { runBrowserPersonalSign } = await import('./sign-with-browser.js');
    await runBrowserPersonalSign(input, opts);
    return;
  }

  // 0. Path selection — exactly one of --burner / --browser / --with-keyring.
  const useBurner = Boolean(opts.burner);
  const useBrowser = Boolean(opts.browser);
  const useKeyring = Boolean(opts.withKeyring);
  const pathsPicked = [useBurner, useBrowser, useKeyring].filter(Boolean).length;
  if (pathsPicked > 1) {
    process.stderr.write('Error: --burner, --browser, and --with-keyring are mutually exclusive.\n');
    process.exit(2);
  }
  if (pathsPicked === 0 && !opts.dryRun) {
    process.stderr.write(
      'Error: pick a deploy path — --burner (throwaway signer), --browser (connected wallet via /sign), --with-keyring --from <name> (chain-binary keyring), or --gen-payload (offline signing).\n'
    );
    process.exit(2);
  }
  if (useBurner && !opts.manager) {
    process.stderr.write('Error: --burner requires --manager <bb1...>. The burner is a throwaway signer; the manager captures lasting collection ownership.\n');
    process.exit(2);
  }
  if (useKeyring && !opts.from) {
    process.stderr.write('Error: --with-keyring requires --from <name>. Pass the keyring identity to sign as.\n');
    process.exit(2);
  }
  if (opts.exec && !useKeyring) {
    process.stderr.write('Error: --exec only applies to --with-keyring. The --burner and --browser paths already broadcast.\n');
    process.exit(2);
  }

  // 1. Resolve network + endpoints. `getApiUrl` asserts network
  // availability (testnet-offline gate), which the keyring path doesn't
  // need — keyring talks to the chain RPC directly, never the indexer.
  // Resolve lazily so `--with-keyring --testnet` works against a private
  // testnet RPC without flipping BITBADGES_TESTNET_OFFLINE.
  const networkName = resolveNetwork(opts);
  // The CLI's `mainnet | local | testnet` types line up 1:1 with the
  // signing client's NetworkMode; assert here so the compiler is happy.
  const network: BurnerNetwork = networkName as NetworkMode;
  const apiUrl = useKeyring ? '' : getApiUrl(opts);
  const nodeUrl = opts.nodeUrl || NETWORK_CONFIGS[network].nodeUrl;
  const apiKey = useKeyring ? undefined : getApiKeyForNetwork(opts);

  if (useBurner && opts.fund === 'faucet' && !apiKey && network !== 'local') {
    process.stderr.write(
      'Warning: --fund faucet requires an API key on non-local networks. Pass --api-key or run `bb settings set apiKey <key>`.\n'
    );
  }

  // 2. Load msg JSON. Accept two shapes:
  //   - Single Msg:   { typeUrl, value }
  //   - Tx wrapper:   { messages: [{typeUrl, value}, ...] }
  // Internally we normalize to an array. Single-msg actions (most of the
  // CLI) emit shape 1; multi-msg actions (bounty accept/deny) emit shape 2.
  let rawInput: any;
  try {
    rawInput = readMsgInput({ msgFile: opts.msgFile, msgStdin: opts.msgStdin, input });
  } catch (err: any) {
    process.stderr.write(`${err?.message || err}\n`);
    process.exit(2);
  }

  let messages: any[];
  if (rawInput && typeof rawInput === 'object' && Array.isArray(rawInput.messages)) {
    messages = rawInput.messages;
    if (messages.length === 0) {
      process.stderr.write('Deploy input has an empty `messages` array — nothing to broadcast.\n');
      process.exit(2);
    }
  } else if (
    rawInput &&
    typeof rawInput === 'object' &&
    typeof rawInput.typeUrl === 'string' &&
    rawInput.value
  ) {
    messages = [rawInput];
  } else {
    const got =
      rawInput == null
        ? String(rawInput)
        : Array.isArray(rawInput)
          ? `array (length ${rawInput.length})`
          : typeof rawInput === 'object'
            ? `object with keys [${Object.keys(rawInput).join(', ')}]`
            : typeof rawInput;
    process.stderr.write(
      `Deploy input has an unexpected shape — expected a single Msg \`{typeUrl, value}\` or a tx wrapper \`{messages: [{typeUrl, value}, ...]}\`.\n` +
        `Got: ${got}.\n`
    );
    process.exit(2);
  }

  // Validate each msg in the array has the {typeUrl, value} shape.
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m || typeof m !== 'object' || typeof m.typeUrl !== 'string' || !m.value) {
      process.stderr.write(
        `Deploy input: message[${i}] is missing \`typeUrl\` or \`value\`. Got: ${JSON.stringify(m)?.slice(0, 100) ?? String(m)}\n`
      );
      process.exit(2);
    }
  }

  // Most legacy paths (burner, dry-run, browser) take a single msg.
  // Keep `msg` as the first one for those branches; the keyring branch
  // handles the full array.
  const msg: any = messages[0];
  const isMultiMsg = messages.length > 1;

  // 2.5 --dry-run short-circuit: simulate the tx and exit before any
  // wallet is generated, funding is requested, or broadcast happens.
  // Backfill the manager so the simulation matches what `runBurnerCreate`
  // would broadcast (the orchestrator does the same backfill internally).
  if (opts.dryRun) {
    if (!apiKey && network !== 'local') {
      process.stderr.write(
        '--dry-run requires an API key on non-local networks (simulate hits the BitBadges API). ' +
          'Pass --api-key or run `bb settings set apiKey <key>`.\n'
      );
      process.exit(2);
    }
    if (msg && msg.value && opts.manager && !msg.value.manager) {
      msg.value.manager = opts.manager;
    }

    const { simulateMessages } = await import('../../builder/tools/queries/simulateTransaction.js');
    const { renderSimulate } = await import('../utils/terminal.js');
    const { prefetchSimulateCollections } = await import('../utils/simulateSymbols.js');
    try {
      const result = await simulateMessages({
        messages: [msg],
        apiKey: apiKey || '',
        apiUrl
      });
      const { emit, commentary, isQuiet } = await import('../utils/envelope.js');
      if (!isQuiet()) {
        const collectionCache = await prefetchSimulateCollections(result, { apiKey: apiKey || '', apiUrl });
        commentary(renderSimulate(result, { stream: process.stderr, events: 'count', collectionCache }));
      }
      emit({ dryRun: true, ...result });
      if (!result.success || result.valid === false) process.exit(1);
      process.exit(0);
    } catch (err: any) {
      const { emitError } = await import('../utils/envelope.js');
      emitError(err, { code: 'dry_run_failed', exitCode: 1 });
    }
  }

  // 2.7 --browser short-circuit: hand off to the BitBadges /sign page,
  // let the user's connected wallet sign and broadcast, capture the tx
  // hash on the loopback listener. Frontend-side TxModal handles
  // account number / sequence / gas / fees auto-fetch from the indexer.
  // Multi-msg txs are passed through as-is — /sign supports the array.
  if (useBrowser) {
    // Backfill manager only on a single-msg create-collection (legacy
    // single-msg shape). Multi-msg txs are application-built and
    // shouldn't be mutated post-hoc.
    if (!isMultiMsg && msg && msg.value && opts.manager && !msg.value.manager) {
      msg.value.manager = opts.manager;
    }
    try {
      // Shared broadcast primitive (single source of truth for the
      // bridgeSign handoff — see cli/utils/deploy-options.ts). deploy.ts
      // keeps the richer post-processing below (--wait-for-indexer).
      const { payload, result } = await browserBroadcast(messages, opts, {
        expectedAddress: opts.expectedAddress ?? opts.manager
      });

      // Optional: hold the CLI open until the indexer surfaces whatever
      // the tx created. Browser flow doesn't return tx events inline, so
      // we re-fetch the tx from the Cosmos LCD using the returned hash,
      // pull the first recognizable entity id (collection / store), and
      // poll the indexer for it. Sign-only short-circuits — there is no
      // broadcast to wait on.
      const waitTimeoutMsBrowser = parseWaitFlag(opts.waitForIndexer);
      if (
        waitTimeoutMsBrowser !== undefined &&
        !opts.signOnly &&
        payload.success &&
        result.hash &&
        result.chain !== 'evm'
      ) {
        const waitStart = Date.now();
        const events = await fetchTxEvents(nodeUrl, result.hash);
        const target = extractEntityFromEvents(events);
        if (target) {
          const remaining = Math.max(1_000, waitTimeoutMsBrowser - (Date.now() - waitStart));
          process.stderr.write(
            `Waiting for indexer to surface ${target.entity} ${target.id} (timeout ${remaining}ms)...\n`
          );
          const waited = await waitForIndexer(target, {
            apiUrl: normalizeApiBaseUrl(apiUrl),
            apiKey,
            timeoutMs: remaining
          });
          if (waited.ok) {
            process.stderr.write(summarizeIndexerHit(waited) + '\n');
          } else {
            process.stderr.write(
              `Indexer didn't catch up within ${waitTimeoutMsBrowser}ms — the tx broadcast succeeded, your ${target.entity} may show up shortly.\n`
            );
          }
          payload.waited = {
            entity: waited.entity,
            id: waited.id,
            attempts: waited.attempts,
            elapsedMs: waited.elapsedMs,
            ok: waited.ok,
            ...(waited.ok ? { body: waited.body } : { lastStatus: waited.lastStatus })
          };
        } else {
          process.stderr.write(
            `--wait-for-indexer: no recognizable entity id in tx events (likely a non-create msg). Skipping wait.\n`
          );
        }
      }

      const { emit, emitError } = await import('../utils/envelope.js');
      emit(payload);
      process.exit(payload.success ? 0 : 1);
      // (emitError unreachable below; reserved for catch.)
      void emitError;
    } catch (err: any) {
      const { emitError } = await import('../utils/envelope.js');
      emitError(err, { code: 'browser_broadcast_failed', exitCode: 1 });
    }
  }

  // 2.8 --with-keyring short-circuit: emit the bitbadgeschaind tx
  // one-liner the user should run. Does not spawn the binary, sign, or
  // broadcast — see cli/utils/keyring-command.ts for rationale.
  if (useKeyring) {
    // Honor an explicit --gas if the user set it; otherwise default to
    // `auto` so --gas-adjustment is meaningful. The deploy-level default
    // of '400000' is the right value for in-process burner signing, not
    // for the chain binary's estimation flow.
    const gasSource = deployCommand.getOptionValueSource('gas');
    const gas = gasSource === 'default' || gasSource === undefined ? 'auto' : String(opts.gas);
    const sharedKeyringOpts = {
      from: String(opts.from),
      network: networkName,
      binary: String(opts.binary ?? 'bitbadgeschaind'),
      keyringBackend: String(opts.keyringBackend ?? 'os'),
      keyringDir: opts.keyringDir ? String(opts.keyringDir) : undefined,
      home: opts.home ? String(opts.home) : undefined,
      chainId: opts.chainId ? String(opts.chainId) : undefined,
      gas,
      gasAdjustment: String(opts.gasAdjustment ?? '1.3'),
      manager: opts.manager ? String(opts.manager) : undefined
    };

    let commandLine: string;
    let msgFilePaths: string[];
    let multiSteps: ReturnType<typeof buildKeyringMultiCommand>['steps'] | undefined;
    let singleBinary = sharedKeyringOpts.binary;
    let singleArgs: string[] = [];
    let tmpDir: string | undefined;
    const cleanupTmpDir = () => {
      if (!tmpDir) return;
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
      tmpDir = undefined;
    };
    const needsCreatedCollectionBind = isMultiMsg && bundleNeedsCreatedCollectionBind(messages);
    try {
      if (isMultiMsg) {
        const r = buildKeyringMultiCommand({ ...sharedKeyringOpts, messages });
        commandLine = r.commandLine;
        msgFilePaths = r.msgFilePaths;
        multiSteps = r.steps;
        tmpDir = r.tmpDir;
      } else {
        const r = buildKeyringCommand({ msg, ...sharedKeyringOpts });
        commandLine = r.commandLine;
        msgFilePaths = [r.msgFilePath];
        singleBinary = r.binary;
        singleArgs = r.args;
        tmpDir = r.tmpDir;
      }
    } catch (err: any) {
      cleanupTmpDir();
      process.stderr.write(`${err?.message || err}\n`);
      process.exit(2);
    }

    const useExec = Boolean(opts.exec);

    // Print-only cannot rewrite later msg files after the create tx
    // commits, so a script that still carries collectionId "0" would
    // resolve to whichever collection is newest when the next tx lands.
    if (!useExec && needsCreatedCollectionBind) {
      cleanupTmpDir();
      process.stderr.write(PRINT_ONLY_PLACEHOLDER_ERROR);
      process.exit(2);
    }

    // Print-only path (legacy default): emit the command + helper notes
    // and exit. The user copy/pastes to broadcast.
    if (!useExec) {
      const { emit, commentary } = await import('../utils/envelope.js');
      if (isMultiMsg) {
        const filesNote =
          msgFilePaths.length > 0
            ? `Wrote ${msgFilePaths.length} msg JSON file(s):\n  ${msgFilePaths.join('\n  ')}\n`
            : '';
        commentary(`\n${filesNote}Multi-msg tx — chain-binary's tx subcommands only take one msg, so the\nbelow runs them in sequence with a 6s sleep between blocks to avoid\nsequence-skew. NOT atomic: if a later step fails, earlier steps remain\non-chain. For atomic multi-msg, use --burner or --browser.\n\nRun:`);
      } else {
        commentary(`\nWrote msg JSON to ${msgFilePaths[0]}\nRun:`);
      }
      const flagsHint = isMultiMsg
        ? 'Append extra flags inside any step (e.g. --memo "...").'
        : 'Append extra flags after the line (e.g. --memo "...").';
      commentary(commandLine);
      commentary(
        `  ${flagsHint}\n  Use --keyring-backend test for non-interactive CI signing.\n  Or pass --exec to run the command in place (TTY-friendly).`
      );
      emit({ commandLine, msgFilePaths, mode: 'print-only', multiMsg: isMultiMsg });
      process.exit(0);
    }

    // --exec path: run the chain binary directly and emit a JSON
    // envelope that matches the burner/browser shape. stdin + stderr
    // inherit so keyring password prompts work; stdout is captured so
    // we can pluck the txhash(es). Multi-msg still runs as sequential
    // txs (NOT atomic) because the chain binary takes one msg per
    // subcommand; --exec runs each step on its own so a later msg
    // with collectionId "0" can be rewritten after the create commits.
    const { emit, emitError, BBErrorCode } = await import('../utils/envelope.js');
    const hashes: string[] = [];
    const execResults: Array<{ txHash: string; result: ChainTxResult | undefined }> = [];

    const runOneCommand = async (binary: string, args: string[]): Promise<{ hash: string; result: ChainTxResult | undefined }> => {
      const execResult = execKeyringCommand(binary, args);
      const txHashMatches = [...execResult.stdout.matchAll(/txhash:\s*([A-F0-9]+)/gi)];
      const stepHashes = txHashMatches.map((m) => m[1]);
      if (execResult.status !== 0 || stepHashes.length === 0) {
        cleanupTmpDir();
        process.stderr.write(
          `\n--exec failed (chain-binary exit ${execResult.status}, ${stepHashes.length} txhash(es) parsed from stdout).\n` +
            (execResult.stdout ? `--- stdout (first 800 chars) ---\n${execResult.stdout.slice(0, 800)}\n` : '')
        );
        // Keep the stdout contract: agents always get an envelope.
        emitError(new Error(`--exec failed: chain binary exited ${execResult.status} with ${stepHashes.length} txhash(es) in its output.`), {
          code: BBErrorCode.BROADCAST_FAILED,
          meta: { path: 'keyring', mode: 'sign-and-broadcast', binaryExitStatus: execResult.status, stdoutExcerpt: execResult.stdout.slice(0, 800) },
          hint: 'Re-run the printed command without --exec to see the full chain-binary error (keyring name, --home, chain-id, fees).',
          exitCode: 1
        });
        return process.exit(1);
      }
      const hash = stepHashes[0];
      const parsedBroadcasts = parseKeyringBroadcastStdout(execResult.stdout);
      const ct = parsedBroadcasts.find((b) => b.txHash.toUpperCase() === hash.toUpperCase());
      // A non-zero CheckTx code means the tx was rejected before inclusion; don't
      // poll the LCD for it (it will never exist), report the code + raw_log.
      const result: ChainTxResult | undefined =
        ct?.checkTxCode !== undefined && ct.checkTxCode !== 0
          ? { code: ct.checkTxCode, height: 0, rawLog: ct.rawLog, events: [] }
          : ((await fetchTxResult(nodeUrl, hash)) ?? queryTxViaBinary(binary, hash, args));
      return { hash, result };
    };

    try {
      if (isMultiMsg && !process.env.BB_QUIET) {
        process.stderr.write(
          '\nMulti-msg --exec: running ' + messages.length + ' sequential tx(s) with 6s sleeps between blocks.\n' +
            'NOT atomic — if a later step fails on-chain, earlier steps stay committed.\n' +
            (needsCreatedCollectionBind
              ? 'Later messages that used collectionId "0" will be rewritten with the new collection id from the create tx.\n'
              : '') +
            'For atomic multi-msg, use --browser instead.\n\n'
        );
      } else if (!process.env.BB_QUIET) {
        process.stderr.write(`\nExecuting (msg JSON at ${msgFilePaths[0]})...\n\n`);
      }

      if (isMultiMsg && multiSteps && multiSteps.length > 0) {
        try {
          const multiResults = await executeKeyringMultiSteps(multiSteps, {
            runStep: (_cmd, step) => runOneCommand(step.binary, step.args),
            sleepImpl: sleep,
            quiet: Boolean(process.env.BB_QUIET)
          });
          for (const r of multiResults) {
            hashes.push(r.txHash);
            execResults.push(r);
          }
        } catch (err) {
          if (err instanceof KeyringBindError) {
            cleanupTmpDir();
            process.stderr.write(`\n${err.message}\n`);
            emitError(err, {
              code: BBErrorCode.BROADCAST_FAILED,
              meta: err.meta,
              exitCode: 1
            });
            return process.exit(1);
          }
          throw err;
        }
      } else {
        const ran = await runOneCommand(singleBinary, singleArgs);
        hashes.push(ran.hash);
        execResults.push({ txHash: ran.hash, result: ran.result });
      }
    } finally {
      cleanupTmpDir();
    }

    // Envelope fields: code / height / events come from the LCD, not the
    // chain-binary exit code (that only reflects broadcast success).
    const [primaryHash, ...extraHashes] = hashes;
    const primaryResult = execResults[0]?.result;
    const additionalTxs: Array<{ txHash: string; code: number; height: number; rawLog?: string }> = [];
    for (let i = 0; i < extraHashes.length; i++) {
      const r = execResults[i + 1]?.result;
      additionalTxs.push({
        txHash: extraHashes[i],
        code: r?.code ?? -1,
        height: r?.height ?? 0,
        rawLog: r?.rawLog
      });
    }

    const allCodesOk = (primaryResult?.code ?? -1) === 0 && additionalTxs.every((t) => t.code === 0);
    const payload: any = {
      success: allCodesOk,
      path: 'keyring',
      mode: 'sign-and-broadcast',
      txHash: primaryHash,
      chain: 'cosmos',
      code: primaryResult?.code,
      height: primaryResult?.height,
      rawLog: primaryResult?.rawLog,
      ...(additionalTxs.length > 0 ? { additionalTxs } : {})
    };

    // Hoist every recognizable id (collectionId, storeId, bidId, ...)
    // out of the primary tx events so callers don't hand-parse events[].
    // Surface-only — independent of the optional --wait-for-indexer poll
    // below (which is intentionally limited to poll-able entities).
    const execEntityIds = extractEntityIds(primaryResult?.events);
    if (Object.keys(execEntityIds).length > 0) {
      payload.entityIds = execEntityIds;
    }

    // Optional indexer wait (matches burner/browser parity). Uses events
    // from the primary tx to extract the entity id.
    const waitTimeoutMsKeyring = parseWaitFlag(opts.waitForIndexer);
    if (waitTimeoutMsKeyring !== undefined && payload.success && primaryResult?.events) {
      const target = extractEntityFromEvents(primaryResult.events);
      if (target) {
        const realApiUrl = getApiUrl(opts);
        const realApiKey = getApiKeyForNetwork(opts);
        process.stderr.write(
          `Waiting for indexer to surface ${target.entity} ${target.id} (timeout ${waitTimeoutMsKeyring}ms)...\n`
        );
        const waited = await waitForIndexer(target, {
          apiUrl: normalizeApiBaseUrl(realApiUrl),
          apiKey: realApiKey,
          timeoutMs: waitTimeoutMsKeyring
        });
        if (waited.ok) {
          process.stderr.write(summarizeIndexerHit(waited) + '\n');
        } else {
          process.stderr.write(
            `Indexer didn't catch up within ${waitTimeoutMsKeyring}ms — the tx broadcast succeeded, your ${target.entity} may show up shortly.\n`
          );
        }
        payload.waited = {
          entity: waited.entity,
          id: waited.id,
          attempts: waited.attempts,
          elapsedMs: waited.elapsedMs,
          ok: waited.ok,
          ...(waited.ok ? { body: waited.body } : { lastStatus: waited.lastStatus })
        };
      } else {
        process.stderr.write(
          `--wait-for-indexer: no recognizable entity id in tx events (likely a non-create msg). Skipping wait.\n`
        );
      }
    }

    if (!payload.success) {
      // Failed or unconfirmed broadcasts must not print ok:true. The full
      // payload (txHash, code, rawLog, additionalTxs) rides in error.details.
      const failed = [{ txHash: primaryHash, code: primaryResult?.code, rawLog: primaryResult?.rawLog }, ...additionalTxs].find((t) => t.code !== 0);
      const why =
        failed?.code === undefined
          ? `could not confirm tx ${failed?.txHash ?? primaryHash} via ${nodeUrl} (no tx result found)`
          : `tx ${failed.txHash} failed with code ${failed.code}${failed.rawLog ? `: ${failed.rawLog}` : ''}`;
      emitError(new Error(`--exec broadcast did not succeed: ${why}`), {
        code: BBErrorCode.BROADCAST_FAILED,
        meta: payload,
        ...(failed?.code === undefined
          ? {
              hint: `The tx was broadcast but its result could not be read, so it may still have committed. Check \`${sharedKeyringOpts.binary} query tx ${failed?.txHash ?? primaryHash}\` before re-running, or a retry can create a duplicate.`
            }
          : {}),
        exitCode: 1
      });
    }
    emit(payload);
    process.exit(0);
  }

  // Burner path is CREATE-ONLY (the wallet is throwaway and dust-funded
  // exactly for one create-collection tx). Multi-msg txs aren't part of
  // that flow and would silently use the wrong gas / wrong manager
  // backfill if we let them through.
  if (useBurner && isMultiMsg) {
    process.stderr.write(
      'Error: --burner does not support multi-msg txs (it is CREATE-ONLY).\n' +
        'For multi-msg actions like bounty accept/deny, use --browser (atomic) or --with-keyring (sequential).\n'
    );
    process.exit(2);
  }

  // Shared burner broadcast primitive (single source of truth for
  // pickBurner + runBurnerCreate — see cli/utils/deploy-options.ts).
  // deploy.ts keeps the dust-recovery hint + --wait-for-indexer below.
  try {
    const { payload, result } = await burnerBroadcast(msg, opts);

    // Targeted hint:" — when the burner failed because the hot wallet
    // came up short on dust (faucet refused, manual funding too small,
    // or the wallet got swept between funding and broadcast), the
    // recovery path is always the same: pull what's left out via
    // `burner sweep` so it doesn't get lost in a one-shot wallet.
    const errStr = String(result.error ?? '').toLowerCase();
    const looksLikeInsufficient =
      errStr.includes('insufficient') || errStr.includes('not enough') || errStr.includes('balance');
    const hint = looksLikeInsufficient && result.ephemeralAddress
      ? `Run \`bb burner sweep ${result.ephemeralAddress} --to <your-real-address>\` to recover dust, or wait for the faucet to refill.`
      : undefined;

    // Optional: hold the CLI open until the indexer has caught up with
    // the broadcast. The burner flow is CREATE-COLLECTION-only, so the
    // entity is always `collection` keyed by the returned collectionId
    // (which itself comes from a brief LCD poll inside runBurnerCreate).
    // If no id surfaced, skip — we'd be polling for an entity the chain
    // never emitted.
    let waited: WaitForIndexerResult | undefined;
    const waitTimeoutMs = parseWaitFlag(opts.waitForIndexer);
    if (result.success && waitTimeoutMs !== undefined && result.collectionId) {
      const target: ExtractedEntity = { entity: 'collection', id: result.collectionId };
      process.stderr.write(
        `Waiting for indexer to surface ${target.entity} ${target.id} (timeout ${waitTimeoutMs}ms)...\n`
      );
      waited = await waitForIndexer(target, {
        apiUrl: normalizeApiBaseUrl(apiUrl),
        apiKey,
        timeoutMs: waitTimeoutMs
      });
      if (waited.ok) {
        process.stderr.write(summarizeIndexerHit(waited) + '\n');
      } else {
        process.stderr.write(
          `Indexer didn't catch up within ${waitTimeoutMs}ms — the tx broadcast succeeded, your ${target.entity} may show up shortly.\n`
        );
      }
    }

    if (hint) (payload as any).hint = hint;
    if (waited) {
      payload.waited = {
        entity: waited.entity,
        id: waited.id,
        attempts: waited.attempts,
        elapsedMs: waited.elapsedMs,
        ok: waited.ok,
        ...(waited.ok ? { body: waited.body } : { lastStatus: waited.lastStatus })
      };
    }
    const { emit } = await import('../utils/envelope.js');
    emit(payload);
    if (!result.success && !result.paused) process.exit(1);
    if (result.paused) process.exit(0);
  } catch (err: any) {
    const { emitError } = await import('../utils/envelope.js');
    emitError(err, { code: 'broadcast_failed', exitCode: 1 });
  }
});
