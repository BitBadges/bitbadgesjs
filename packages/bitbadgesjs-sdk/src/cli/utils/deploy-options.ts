/**
 * Shared deploy flags + executor for every tx-emitting command.
 *
 * Mirrors the `addNetworkOptions` / output-flag helpers: any command
 * that produces a `{ typeUrl, value }` msg attaches `addDeployOptions`
 * and routes its output through `runEmitOrDeploy` (or, for commands that
 * already emit their own envelope, `isDeployRequested` + `executeDeploy`).
 *
 * Default (no deploy flag) → the msg JSON is emitted to stdout, so
 * `... | bb deploy` and scripting keep working unchanged. With
 * `--browser` / `--burner` the same msg is broadcast inline via the
 * canonical paths. Naming is the concise set used by standalone
 * `bb deploy` (`--browser`, `--burner`, …) so the interface is identical
 * everywhere.
 */
import type { Command } from 'commander';
import crypto from 'crypto';
import { tagHelpGroups } from './help-groups.js';
import type { NetworkMode } from '../../signing/types.js';
import type { BurnerNetwork } from './burner.js';
import { DEFAULT_FEE_DENOM } from './denom.js';

export interface DeployOpts {
  browser?: boolean;
  burner?: boolean;
  signOnly?: boolean;
  frontendUrl?: string;
  open?: boolean; // commander sets `open: false` for --no-open
  timeout?: string;
  expectedAddress?: string;
  fund?: string;
  fee?: string;
  feeDenom?: string;
  gas?: string;
  new?: boolean;
  reuse?: string;
  nonInteractive?: boolean;
  pollTimeout?: string;
  manager?: string;
  creator?: string;
  nodeUrl?: string;
  port?: string; // --browser loopback port pin (standalone `bb deploy` only)
}

/** Add `--option` only if the command hasn't already declared it. */
function addOptionIfMissing(cmd: Command, flags: string, description: string, defaultValue?: string): Command {
  const longFlag = flags.match(/--[a-z][a-z0-9-]*/)?.[0];
  if (longFlag && (cmd as any)._findOption?.(longFlag)) return cmd;
  return defaultValue !== undefined ? cmd.option(flags, description, defaultValue) : cmd.option(flags, description);
}

/**
 * Attach the standardized deploy flag set + "Deploy" help-group tags.
 * Idempotent per flag — safe on commands that predefine `--manager`,
 * `--gas`, etc.
 */
export function addDeployOptions(cmd: Command): Command {
  addOptionIfMissing(cmd, '--burner', 'Broadcast inline via the throwaway burner flow (CREATE-ONLY). Requires --manager.');
  addOptionIfMissing(cmd, '--browser', 'Broadcast inline by handing off to the BitBadges /sign page; sign with your connected wallet (Keplr, MetaMask, …).');
  addOptionIfMissing(cmd, '--sign-only', 'With --browser: have the wallet sign but not broadcast — returns the signed tx bytes.');
  addOptionIfMissing(cmd, '--frontend-url <url>', 'With --browser: override the frontend base URL.');
  addOptionIfMissing(cmd, '--no-open', 'With --browser: print the sign URL instead of auto-launching the browser.');
  addOptionIfMissing(cmd, '--timeout <seconds>', 'With --browser: how long to wait for the wallet to confirm (default 300, max 1800).');
  addOptionIfMissing(cmd, '--expected-address <addr>', 'With --browser: bb1.../0x... the connected wallet must match. Defaults to --manager / --creator.');
  addOptionIfMissing(cmd, '--fund <mode>', 'With --burner: funding source for the burner (faucet | manual)', 'faucet');
  addOptionIfMissing(cmd, '--fee <amount>', 'With --burner: fee in ubadge (0 = automatic). Browser fees are set in wallet review.', '0');
  addOptionIfMissing(cmd, '--fee-denom <symbol|denom>', 'With --burner: fee denom: BADGE or ubadge.', DEFAULT_FEE_DENOM);
  addOptionIfMissing(cmd, '--gas <number>', 'With --burner: gas limit. Browser gas is set in wallet review.', '400000');
  addOptionIfMissing(cmd, '--new', 'With --burner: skip the picker and always create a fresh wallet');
  addOptionIfMissing(cmd, '--reuse <selector>', 'With --burner: reuse a specific saved burner by address or recovery file path');
  addOptionIfMissing(cmd, '--non-interactive', 'With --burner: never prompt; on any prompt point save state and exit for later resume');
  addOptionIfMissing(cmd, '--poll-timeout <seconds>', 'With --burner: seconds to wait for funding to land before prompting/exiting', '60');
  tagHelpGroups(cmd, {
    '--burner': 'Deploy',
    '--browser': 'Deploy',
    '--sign-only': 'Deploy',
    '--frontend-url': 'Deploy',
    '--no-open': 'Deploy',
    '--timeout': 'Deploy',
    '--expected-address': 'Deploy',
    '--fund': 'Deploy',
    '--fee': 'Deploy',
    '--fee-denom': 'Deploy',
    '--gas': 'Deploy',
    '--new': 'Deploy',
    '--reuse': 'Deploy',
    '--non-interactive': 'Deploy',
    '--poll-timeout': 'Deploy'
  });
  return cmd;
}

/** True if the user asked for an inline broadcast (vs. emit JSON). */
export function isDeployRequested(opts: DeployOpts): boolean {
  return Boolean(opts.browser || opts.burner);
}

/**
 * Execute the inline broadcast for an already-built `{ typeUrl, value }`
 * msg. Behavior is verbatim the build.ts `--deploy-with-*` blocks it
 * replaces — only the flag NAMES changed (`--deploy-with-browser` →
 * `--browser`, etc.). Process-exits on completion/failure like the
 * original (does not return on the deploy paths).
 */
/**
 * The single source of truth for the **browser** broadcast mechanic
 * (bridgeSign handoff to the /sign page). Multi-msg capable. Does NOT
 * process.exit or emit — returns `{ payload, result }` so callers can
 * layer their own post-processing (the standalone `bb deploy` adds
 * --wait-for-indexer; the inline `executeDeploy` just prints + exits).
 *
 * On a cancelled/rejected sign it writes the stderr notice and returns
 * a `payload.success === false` (caller decides the exit code). A
 * thrown bridge error propagates to the caller's catch.
 */
export async function browserBroadcast(
  messages: { typeUrl: string; value: any }[],
  opts: DeployOpts,
  ctx: { expectedAddress?: string } = {}
): Promise<{ payload: any; result: any }> {
  const [
    { getApiUrl, getApiKeyForNetwork, resolveNetwork },
    { NETWORK_CONFIGS },
    { parseBrowserTxRequest, parseBrowserTxResult },
    { saveSigningRequest, setSigningRequestUrl, finishSigningRequest },
    { bridgeSign, resolveFrontendUrl }
  ] = await Promise.all([
    import('./io.js'),
    import('../../signing/types.js'),
    import('../../core/browser-signing.js'),
    import('./signing-requests.js'),
    import('../auth/browser-bridge.js')
  ]);
  const networkName = resolveNetwork(opts as any);
  const apiUrl = getApiUrl(opts as any);
  const apiKey = getApiKeyForNetwork(opts as any);
  const frontendUrl = resolveFrontendUrl(networkName, opts.frontendUrl);
  const expectedAddress = opts.expectedAddress ?? ctx.expectedAddress ?? opts.manager ?? opts.creator;
  if (!expectedAddress) throw new Error('Browser signing requires --expected-address, --creator or --manager to identify the signer.');
  const rawTimeout = opts.timeout === undefined ? 300 : Number(opts.timeout);
  if (!Number.isFinite(rawTimeout) || rawTimeout <= 0) throw new Error('Invalid browser signing timeout');
  const requestedTimeoutSec = Math.min(1800, Math.max(60, rawTimeout));
  const config = NETWORK_CONFIGS[networkName];
  const request = parseBrowserTxRequest({
    version: 2, requestId: crypto.randomBytes(16).toString('hex'),
    network: networkName, chain: 'cosmos', chainId: config.cosmosChainId,
    evmChainId: String(config.evmChainId), expiresAt: Date.now() + requestedTimeoutSec * 1000,
    txsInfo: messages.map((m) => ({ type: m.typeUrl, msg: m.value })),
    expectedAddress, signOnly: !!opts.signOnly
  });
  saveSigningRequest(request);
  process.stderr.write(`Signing request ${request.requestId}. Inspect with bb dev requests status ${request.requestId}.\n`);
  process.stderr.write(`\nOpening browser to ${frontendUrl}/sign for ${opts.signOnly ? 'signing without broadcast (supported Cosmos wallets only)' : 'wallet signature and submission'}...\n`);
  process.stderr.write('Browser fees and gas are chosen in wallet review; CLI --fee, --fee-denom and --gas are not applied.\n');
  let result;
  try { result = parseBrowserTxResult(await bridgeSign({
    mode: 'tx',
    payload: request,
    baseUrl: apiUrl,
    frontendUrl,
    apiKey,
    timeoutMs: requestedTimeoutSec * 1000,
    noOpen: opts.open === false,
    port: opts.port ? Number(opts.port) : undefined,
    onReady: url => setSigningRequestUrl(request.requestId, url),
  }), request); }
  catch (error) {
    try { finishSigningRequest(request.requestId, { requestId: request.requestId, outcome: 'unknown', error: 'Handoff ended without a valid callback. Check wallet activity and chain status before retrying.' }); }
    catch { process.stderr.write('Could not record signing outcome; preserve the request ID and reconcile before retrying.\n'); }
    throw error;
  }
  try { finishSigningRequest(request.requestId, result); }
  catch { process.stderr.write('Could not save the signing result. Preserve the result returned below for reconciliation.\n'); }
  if (result.outcome === 'cancelled' || result.outcome === 'error' || result.outcome === 'unknown') {
    const error = result.error || 'User cancelled signing';
    process.stderr.write(`Browser signing ended: ${error}\n`);
    return { payload: {
      success: false, path: 'browser', requestId: request.requestId, outcome: result.outcome, error,
      ...(result.outcome === 'unknown' ? { requestId: result.requestId, confirmed: false, verification: 'unverified', retrySafe: false } : {})
    }, result };
  }
  const payload: any = {
    success: true, path: 'browser', outcome: result.outcome, confirmed: false, verification: 'unverified',
    requestId: request.requestId, address: result.address, network: request.network, chainId: request.chainId, chain: result.chain,
    ...(result.outcome === 'signed'
      ? { mode: 'sign-only', signedTx: result.signedTx }
      : { mode: 'sign-and-broadcast', txHash: result.hash })
  };
  return { payload, result };
}

/**
 * The single source of truth for the **burner** broadcast mechanic
 * (pickBurner + runBurnerCreate). CREATE-ONLY. Returns
 * `{ payload, result }`; no process.exit/emit (caller layers the
 * dust-recovery hint / --wait-for-indexer / exit). Caller is
 * responsible for the `--manager` guard before calling.
 */
export async function burnerBroadcast(
  builtMsg: { typeUrl: string; value: any },
  opts: DeployOpts
): Promise<{ payload: any; result: any }> {
  const [
    { getApiUrl, getApiKeyForNetwork, resolveNetwork },
    { NETWORK_CONFIGS },
    { runBurnerCreate, pickBurner },
    { requireBbDenom }
  ] = await Promise.all([
    import('./io.js'),
    import('../../signing/types.js'),
    import('./burner.js'),
    import('./denom.js')
  ]);
  const networkName = resolveNetwork(opts as any);
  const network: BurnerNetwork = networkName as NetworkMode;
  const apiUrl = getApiUrl(opts as any);
  const nodeUrl = opts.nodeUrl || NETWORK_CONFIGS[network].nodeUrl;
  const apiKey = getApiKeyForNetwork(opts as any);

  if ((opts.fund ?? 'faucet') === 'faucet' && !apiKey && network !== 'local') {
    process.stderr.write(
      'Warning: --fund faucet requires an API key on non-local networks. Pass --api-key or run `bb settings set apiKey <key>`.\n'
    );
  }

  const choice = await pickBurner({
    network,
    nodeUrl,
    forceNew: Boolean(opts.new),
    reuseSelector: opts.reuse
  });

  const result = await runBurnerCreate({
    msg: builtMsg,
    network,
    apiUrl,
    nodeUrl,
    manager: opts.manager!,
    fund: opts.fund === 'manual' ? 'manual' : 'faucet',
    apiKey,
    fee: { amount: String(opts.fee ?? '0'), denom: requireBbDenom(String(opts.feeDenom ?? DEFAULT_FEE_DENOM), '--fee-denom') },
    gas: Number(opts.gas ?? 400000),
    reuseRecord: choice.kind === 'reuse' ? choice.record : undefined,
    nonInteractive: Boolean(opts.nonInteractive) || !process.stdout.isTTY,
    pollTimeoutMs: Number(opts.pollTimeout ?? 60) * 1000
  });

  const payload = {
    success: result.success,
    ephemeralAddress: result.ephemeralAddress,
    recoveryPath: result.recoveryPath,
    txHash: result.txHash,
    collectionId: result.collectionId ?? null,
    paused: result.paused,
    error: result.error
  };
  return { payload, result };
}

export type DeployablePayload =
  | { typeUrl: string; value: any }
  | { messages: { typeUrl: string; value: any }[] };

export async function executeDeploy(
  builtMsg: DeployablePayload,
  opts: DeployOpts,
  ctx: { expectedAddress?: string } = {}
): Promise<void> {
  if (opts.browser && opts.burner) {
    process.stderr.write('\nError: --browser and --burner are mutually exclusive.\n');
    process.exit(2);
  }

  const messages = 'messages' in builtMsg ? builtMsg.messages : [builtMsg];

  if (opts.browser) {
    try {
      const { payload } = await browserBroadcast(messages, opts, ctx);
      process.stdout.write('\n' + JSON.stringify(payload, null, 2) + '\n');
      process.exit(payload.success ? 0 : 1);
    } catch (err: any) {
      process.stderr.write(`Browser broadcast failed: ${err?.message || err}\n`);
      process.exit(1);
    }
  }

  if (opts.burner) {
    if (messages.length !== 1) {
      process.stderr.write(
        '\nError: --burner only supports single-message collection creation. Use --browser or pipe to `bb deploy` for multi-message transactions.\n'
      );
      process.exit(2);
    }
    if (!opts.manager) {
      process.stderr.write(
        '\nError: --burner requires --manager <bb1...>. The burner is a throwaway signer; the manager address captures lasting collection ownership.\n'
      );
      process.exit(2);
    }
    try {
      const { payload, result } = await burnerBroadcast(messages[0], opts);
      process.stdout.write('\n' + JSON.stringify(payload, null, 2) + '\n');
      if (!result.success && !result.paused) process.exit(1);
      process.exit(0);
    } catch (err: any) {
      process.stderr.write(`Burner deploy failed: ${err?.message || err}\n`);
      process.exit(1);
    }
  }
}

/**
 * Emit the msg as JSON (default; keeps `| bb deploy` working) UNLESS a
 * deploy flag was passed, in which case broadcast inline. For commands
 * whose only output is the tx msg (single or `{ messages: [...] }`).
 * Commands that emit a richer envelope (e.g. `bb build`) should call
 * `isDeployRequested` + `executeDeploy` themselves so they keep emitting
 * their envelope first.
 */
export async function runEmitOrDeploy(
  builtMsg: DeployablePayload,
  opts: DeployOpts,
  ctx: { emit: (msg: any) => void; expectedAddress?: string }
): Promise<void> {
  if (!isDeployRequested(opts)) {
    ctx.emit(builtMsg);
    return;
  }
  await executeDeploy(builtMsg, opts, { expectedAddress: ctx.expectedAddress });
}
