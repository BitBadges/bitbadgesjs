#!/usr/bin/env node
import { Command, Help } from 'commander';
import { HELP_GROUP_ORDER } from './utils/help-groups.js';
import { emitDeprecation } from './utils/deprecation.js';
import { getCliPackageVersion } from './utils/package-version.js';
import { resolveHelpJsonScope } from './utils/help-json-scope.js';
import { emitError, BBErrorCode } from './utils/envelope.js';
import { detectUnknownSubcommand, formatUnknownSubcommandError } from './utils/unknown-subcommand.js';
import { makeDeprecatedAlias } from './utils/deprecated-alias.js';
import { makeBuildAlias } from './utils/build-alias.js';
import { maybePrintFirstRunBanner } from './utils/first-run.js';
import { enableSuggestionsTreeWide } from './utils/suggestions.js';

// Apply a custom Help subclass globally so every command + sub-subcommand
// inherits the "Required: / Options:" split, not just the root. Commander
// doesn't inherit `.configureHelp(...)` down the subcommand tree, so for
// deep commands like `bb intents create --help` we need to override at the
// `Help` class level. Defined here so the override is in scope before any
// subcommand is instantiated.
// ── Layout primitives ────────────────────────────────────────────────────────
const TERM_COL = 30;
const HELP_WIDTH = Math.max(80, process.stdout.columns ?? 100);

function wrapText(text: string, width: number, indent: string): string {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    if (!para) { out.push(indent); continue; }
    let line = '';
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      if (line && line.length + 1 + word.length > width) {
        out.push(indent + line);
        line = word;
      } else {
        line = line ? `${line} ${word}` : word;
      }
    }
    if (line) out.push(indent + line);
  }
  return out.join('\n');
}

function renderRow(term: string, description: string, leftPad: number, termCol: number = TERM_COL): string {
  const left = ' '.repeat(leftPad);
  const descIndentLen = leftPad + termCol + 2;
  const descIndent = ' '.repeat(descIndentLen);
  const descWidth = Math.max(20, HELP_WIDTH - descIndentLen);
  const wrapped = description ? wrapText(description, descWidth, descIndent) : '';
  if (term.length <= termCol) {
    return wrapped ? `${left}${term.padEnd(termCol)}  ${wrapped.trimStart()}` : `${left}${term}`;
  }
  return wrapped ? `${left}${term}\n${wrapped}` : `${left}${term}`;
}

class GroupedHelp extends Help {
  formatHelp(cmd: Command, helper: Help): string {
    const sections: string[] = [];
    sections.push(`Usage: ${helper.commandUsage(cmd)}`);
    const desc = helper.commandDescription(cmd);
    if (desc) {
      sections.push('', wrapText(desc, HELP_WIDTH, ''));
    }

    const argList = helper.visibleArguments(cmd);
    if (argList.length > 0) {
      sections.push('', 'Arguments:');
      for (const arg of argList) {
        sections.push(renderRow(helper.argumentTerm(arg), helper.argumentDescription(arg), 2));
      }
    }

    const optList = helper.visibleOptions(cmd);
    const requiredOpts = optList.filter((o: any) => o.mandatory);
    const optionalOpts = optList.filter((o: any) => !o.mandatory);
    if (requiredOpts.length > 0) {
      sections.push('', 'Required:');
      for (const opt of requiredOpts) {
        sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
      }
    }
    if (optionalOpts.length > 0) {
      sections.push('', 'Options:');
      const ungrouped: any[] = [];
      const byGroup = new Map<string, any[]>();
      for (const opt of optionalOpts) {
        const g = (opt as any).helpGroupHeading;
        if (!g) { ungrouped.push(opt); continue; }
        if (!byGroup.has(g)) byGroup.set(g, []);
        byGroup.get(g)!.push(opt);
      }
      for (const opt of ungrouped) {
        sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
      }
      const orderedGroups = [
        ...HELP_GROUP_ORDER,
        ...Array.from(byGroup.keys()).filter((g) => !(HELP_GROUP_ORDER as readonly string[]).includes(g))
      ];
      for (const group of orderedGroups) {
        const groupOpts = byGroup.get(group);
        if (!groupOpts || groupOpts.length === 0) continue;
        sections.push('', `  ${group}:`);
        for (const opt of groupOpts) {
          sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 4, TERM_COL - 2));
        }
      }
    }

    const subList = helper.visibleCommands(cmd);
    if (subList.length > 0) {
      sections.push('', 'Commands:');
      for (const sub of subList) {
        sections.push(renderRow(helper.subcommandTerm(sub), helper.subcommandDescription(sub), 2));
      }
    }

    return sections.join('\n') + '\n';
  }
}

// Replace Command.prototype.createHelp so every Command — including
// subcommands constructed inside lazy imports below — picks up GroupedHelp.
// Must run BEFORE any `new Command(...)` calls.
(Command.prototype as any).createHelp = function () {
  return Object.assign(new GroupedHelp(), this.configureHelp());
};

// First-run policies + tab-completion banner.
maybePrintFirstRunBanner(process.argv);

const cliVersion = getCliPackageVersion(process.argv[1]);
const program = new Command();

program
  .name('bitbadges-cli')
  .description('BitBadges CLI — flat verb-first surface for building, inspecting, and shipping token transactions. Output is JSON by default (no --json flag needed). On npm-only installs, run `bb ...` examples as `bitbadges-cli ...`.')
  .version(cliVersion);

program.addHelpText(
  'after',
  '\nChaosnet warning: BitBadges is running on Chaosnet, a beta testing\n' +
  'period for the protocol. The software is unaudited, transactions use\n' +
  'real tokens (any losses are permanent), and the network may have\n' +
  'downtime or unexpected behavior. Use at your own risk.\n' +
  '\nTerms, privacy, and acceptable-use policies: https://bitbadges.io/policies\n' +
  'By using `bitbadges-cli` you agree to the policies linked above.\n'
);

program.option('--help-json', 'Output all commands as structured JSON (for LLMs)');
program.option('-q, --quiet', 'Silence stderr commentary (auto-review banners, "Written to" notices, etc). Errors still emit. Equivalent to BB_QUIET=1.');

if (process.argv.includes('--quiet') || process.argv.includes('-q')) {
  process.env.BB_QUIET = '1';
}

// ── Lazy command manifest ────────────────────────────────────────────────────
//
// Previously `cli/index.ts` eagerly imported all 45+ command modules at startup
// (~3,000 module loads, ~330 ms, ~131 MB RSS even for `bb --help` or a single
// `bb build vault` command). Keeping lightweight command descriptors here lets
// `bb --help` / `bb --version` / unknown-command errors load 0 command modules,
// and single-command invocations dynamically import ONLY the command executed.

interface CommandManifestEntry {
  name: string;
  aliases?: string[];
  term: string;
  description: string;
  load: () => Promise<Command>;
  hiddenFromGroups?: boolean;
}

const STANDARD_BUILD_ALIASES: Record<string, string> = {
  auctions: 'auction',
  bounties: 'bounty',
  crowdfunds: 'crowdfund',
  'credit-tokens': 'credit-token',
  'spendable-credits': 'spendable-credit',
  intents: 'intent',
  'pay-requests': 'payment-request',
  'prediction-markets': 'prediction-market',
  products: 'product-catalog',
  'smart-tokens': 'smart-token',
  subscriptions: 'subscription',
  vault: 'vault'
};

const HELP_GROUPS: { title: string; commands: CommandManifestEntry[] }[] = [
  {
    title: 'Build & ship a transaction',
    commands: [
      {
        name: 'build',
        term: 'build',
        description: 'Deterministic transaction builders — flag-based generators for vaults, NFTs, subscriptions, bounties, and more. Output: ready-to-sign JSON. To broadcast, pipe into `bb deploy --burner`.',
        load: async () => (await import('./commands/build.js')).buildCommand
      },
      {
        name: 'check',
        term: 'check [options] <input>',
        description: 'Analyze a built transaction or collection. Default: full check (validate + review + metadata). Use --depth to narrow scope.',
        load: async () => (await import('./commands/check.js')).checkCommand
      },
      {
        name: 'explain',
        term: 'explain [options] <input>',
        description: 'Explain a transaction or collection in plain English. Input: JSON file, inline JSON, numeric collection ID, or - for stdin.',
        load: async () => (await import('./commands/explain.js')).explainCommand
      },
      {
        name: 'simulate',
        term: 'simulate [options] <input>',
        description: 'Dry-run a built tx against the BitBadges API simulate endpoint. Returns gas + per-address net balance changes. Input: JSON file, inline JSON, or - for stdin.',
        load: async () => (await import('./commands/simulate.js')).simulateCommand
      },
      {
        name: 'preview',
        term: 'preview [options] <input>',
        description: 'Upload a tx to the indexer and print a shareable bitbadges.io preview URL. Input: JSON file, inline JSON, or - for stdin.',
        load: async () => (await import('./commands/preview.js')).previewCommand
      },
      {
        name: 'deploy',
        term: 'deploy [options] [input]',
        description: 'Broadcast a msg. Pick one path: --burner (throwaway signer) or --browser (your wallet via /sign handoff).',
        load: async () => (await import('./commands/deploy.js')).deployCommand
      },
      {
        name: 'tx',
        term: 'tx',
        description: 'Chain-RPC tx queries — confirm a broadcast txHash committed (and surface its events).',
        load: async () => (await import('./commands/tx.js')).txCommand
      }
    ]
  },
  {
    title: 'Indexer access',
    commands: [
      {
        name: 'api',
        term: 'api [options]',
        description: 'BitBadges Indexer API client (134 routes). Call any API endpoint from the CLI.',
        load: async () => (await import('./commands/api.js')).createApiCommand()
      },
      {
        name: 'auth',
        term: 'auth',
        description: 'Authenticate against the BitBadges indexer (wallet-agnostic Blockin flow).',
        load: async () => (await import('./commands/auth.js')).authCommand
      }
    ]
  },
  {
    title: 'Local state',
    commands: [
      {
        name: 'settings',
        term: 'settings',
        description: 'Manage CLI settings (~/.bitbadges/config.json)',
        load: async () => (await import('./commands/settings.js')).settingsCommand
      },
      {
        name: 'burner',
        term: 'burner',
        description: 'Manage throwaway dust-only burners used by `deploy --burner`.',
        load: async () => (await import('./commands/burner.js')).burnerCommand
      },
      {
        name: 'session',
        term: 'session',
        description: 'Inspect, dump, or reset persisted builder sessions (under ~/.bitbadges/sessions/).',
        load: async () => (await import('./commands/session.js')).sessionCommand
      }
    ]
  },
  {
    title: 'Discovery',
    commands: [
      {
        name: 'doctor',
        term: 'doctor [options]',
        description: 'Environment + connectivity health check. Verifies Node/SDK/config/API key/MCP bin/session integrity. Pass --with-preview to also probe the indexer\'s shareable-preview upload + fetch roundtrip.',
        load: async () => (await import('./commands/doctor.js')).doctorCommand
      }
    ]
  },
  {
    title: 'Dev / agent surface',
    commands: [
      {
        name: 'dev',
        term: 'dev',
        description: 'Builder primitives, resources, docs, skills, pubkey derivation — agent-facing surface.',
        load: async () => (await import('./commands/dev.js')).devCommand
      }
    ]
  },
  {
    title: 'Account & lookup',
    commands: [
      {
        name: 'account',
        term: 'account',
        description: 'Read-only user views (mirrors bitbadges.io/account/<addr>) + address utilities.\n  Use `all` / `me` for a bundle, or pick a subcommand for one section.',
        load: async () => (await import('./commands/account.js')).accountCommand
      },
      {
        name: 'amount',
        term: 'amount',
        description: 'Coin amount math — display ↔ raw conversion, slippage, and wrapper-path conversion previews.',
        load: async () => (await import('./commands/amount.js')).amountCommand
      },
      {
        name: 'url',
        term: 'url',
        description: 'Resolve canonical BitBadges URLs — explorer links for tx hashes, app links for collections / badges / accounts.',
        load: async () => (await import('./commands/url.js')).urlCommand
      }
    ]
  },
  {
    title: 'Swap & DEX',
    commands: [
      {
        name: 'swap',
        term: 'swap',
        description: 'Cross-chain swap helpers — assets, chains, balances, route estimates, tracking, activity. (Intent Exchange moved to top-level `bb intents`.)',
        load: async () => (await import('./commands/swap.js')).swapCommand
      },
      {
        name: 'pools',
        term: 'pools',
        description: 'Liquidity pool browser — list, show, by-denom, by-assets, batch. Requires API key.',
        load: async () => (await import('./commands/pools.js')).poolsCommand
      },
      {
        name: 'pairs',
        term: 'pairs',
        description: 'Asset-pair analytics — top gainers/losers, highest volume, price-sorted, text search.',
        load: async () => (await import('./commands/pairs.js')).pairsCommand
      },
      {
        name: 'balances',
        term: 'balances',
        description: 'Read balances for an address. Three asset-scoped subcommands: ics20 (Cosmos native/IBC fungibles), bitbadges (BitBadges-standard tokens), assets (swap-consolidated view).',
        load: async () => (await import('./commands/balances.js')).balancesCommand
      },
      {
        name: 'price',
        term: 'price [options] <denoms-or-symbols...>',
        description: 'Indexer-served USD price lookup for BitBadges-chain assets. Accepts denoms (ubadge, ibc/...) or symbols (BADGE) — symbols resolve via /assetPairs/search. Cross-chain prices live in `bb swap` (Skip:Go). Requires API key.',
        load: async () => (await import('./commands/price.js')).priceCommand
      },
      {
        name: 'assets',
        term: 'assets',
        description: 'Browse the BitBadges chain assets via the indexer. Source-of-truth: /assetPairs (same as BrowseAssetsTab). Requires API key.',
        load: async () => (await import('./commands/assets.js')).assetsCommand
      }
    ]
  },
  {
    title: 'Standards (end-user actions)',
    commands: [
      {
        name: 'pay-requests',
        term: 'pay-requests',
        description: 'End-user surface for the PaymentRequest standard — list / show / pay / deny / status. Build new via `bb build payment-request`. Every action validates conformance before emitting.',
        load: async () => (await import('./commands/pay-requests.js')).payRequestsCommand
      },
      {
        name: 'bounties',
        term: 'bounties',
        description: 'End-user surface for the Bounty standard — list / show / accept / deny / claim-refund / status. Build new via `bb build bounty`. Accept and deny emit a {messages:[vote, transfer]} multi-msg tx wrapper.',
        load: async () => (await import('./commands/bounties.js')).bountiesCommand
      },
      {
        name: 'subscriptions',
        term: 'subscriptions',
        description: 'End-user surface for the Subscriptions standard — list tiers, check status, claim, enable / cancel renewal. Build new via `bb build subscription`.',
        load: async () => (await import('./commands/subscriptions.js')).subscriptionsCommand
      },
      {
        name: 'intents',
        term: 'intents',
        description: 'Intent Exchange — list / show / create / fill / cancel intents (off-chain OTC swap offers via user outgoing approvals).',
        load: async () => (await import('./commands/intents.js')).intentsCommand
      },
      {
        name: 'credit-tokens',
        term: 'credit-tokens',
        description: 'End-user surface for the Credit Token standard — list tiers / show / purchase. Build new via `bb build credit-token`.',
        load: async () => (await import('./commands/credit-tokens.js')).creditTokensCommand
      },
      {
        name: 'spendable-credits',
        term: 'spendable-credits',
        description: 'Inspect, purchase, or consume whole service credits. Consumption is irreversible; delivery requires provider receipt acceptance.',
        load: async () => (await import('./commands/spendable-credits.js')).spendableCreditsCommand
      },
      {
        name: 'products',
        term: 'products',
        description: 'End-user surface for the Products standard — list / show / purchase. Build new via `bb build product-catalog`.',
        load: async () => (await import('./commands/products.js')).productsCommand
      },
      {
        name: 'crowdfunds',
        aliases: ['crowdfund'],
        term: 'crowdfunds|crowdfund',
        description: 'End-user surface for the Crowdfund standard — list / show / status / contribute / withdraw / refund. Build new via `bb build crowdfund`.',
        load: async () => (await import('./commands/crowdfunds.js')).crowdfundsCommand
      },
      {
        name: 'auctions',
        term: 'auctions',
        description: 'End-user surface for the Auction standard — list / show / status / place-bid / cancel-bid / accept-bid. Build new via `bb build auction`.',
        load: async () => (await import('./commands/auctions.js')).auctionsCommand
      },
      {
        name: 'prediction-markets',
        term: 'prediction-markets',
        description: 'End-user surface for the Prediction Market standard — list / show / status / buy / sell / cancel / deposit / redeem / resolve. Build new via `bb build prediction-market`.',
        load: async () => (await import('./commands/prediction-markets.js')).predictionMarketsCommand
      },
      {
        name: 'smart-tokens',
        term: 'smart-tokens',
        description: 'End-user surface for the Smart Token standard — list / show / status / deposit / withdraw. Build new via `bb build smart-token`. Smart Tokens are the unified primitive behind vaults, AI agent vaults, and tradable wrapped tokens.',
        load: async () => (await import('./commands/smart-tokens.js')).smartTokensCommand
      },
      {
        name: 'vault',
        aliases: ['vaults'],
        term: 'vault|vaults',
        description: 'End-user surface for the Vault standard — list / show / status / deposit / withdraw / emergency-migrate. Build new via `bb build vault` (or `bb vault build`).',
        load: async () => (await import('./commands/vault.js')).vaultCommand
      },
      {
        name: 'ibc-token',
        aliases: ['ibc-tokens'],
        term: 'ibc-token|ibc-tokens',
        description: 'End-user surface for the IBC Token Factory standard — show / status / wrap / unwrap. Inspects Cosmos Coin wrapper paths (`badges:<id>:<denom>`) and builds unsigned wrap/unwrap transfers.',
        load: async () => (await import('./commands/ibc-token.js')).ibcTokenCommand
      },
      {
        name: 'issuer-controlled',
        term: 'issuer-controlled',
        description: 'End-user surface for the Issuer-Controlled Tokens standard — show / status / mint / transfer / revoke / freeze.',
        load: async () => (await import('./commands/issuer-controlled.js')).issuerControlledCommand
      },
      {
        name: 'standards',
        term: 'standards',
        description: 'Inspect supported standard profiles without treating discovery tags as execution guarantees.',
        load: async () => (await import('./commands/standards.js')).standardsCommand
      },
      {
        name: 'nfts',
        term: 'nfts',
        description: 'Orderbook trading on BitBadges collections — bid / list / cancel / buy / sell / orders / history / build.',
        load: async () => (await import('./commands/nfts.js')).nftsCommand
      },
      {
        name: 'custom-2fa',
        term: 'custom-2fa',
        description: 'Custom-2FA standard — issue short-lived two-factor tokens. Create the collection with `bb build custom-2fa`, then `mint`.',
        load: async () => (await import('./commands/custom-2fa.js')).custom2faCommand
      },
      {
        name: 'dynamic-stores',
        term: 'dynamic-stores',
        description: 'On-chain dynamic store CRUD (address → boolean maps). Build txs for create/update/delete/add/remove + read store contents via the indexer.',
        load: async () => (await import('./commands/dynamic-stores.js')).dynamicStoresCommand
      }
    ]
  },
  {
    title: 'Misc',
    commands: [
      {
        name: 'completion',
        term: 'completion [shell]',
        description: 'Generate a bash/zsh completion script. Pipe into your shell rc file.',
        load: async () => (await import('./commands/completion.js')).makeCompletionCommand(program)
      }
    ]
  }
];

const UNGROUPED_COMMANDS: CommandManifestEntry[] = [
  {
    name: 'sign-with-browser',
    term: 'sign-with-browser [options] [input]',
    description: 'Browser-bridge personal sign for any message.',
    hiddenFromGroups: true,
    load: async () => (await import('./commands/sign-with-browser.js')).signWithBrowserCommand
  },
  {
    name: 'gen-tx-payload',
    term: 'gen-tx-payload [options] [input]',
    description: 'Convert msg JSON → SignDoc / EVM tx ready for an external signer.',
    hiddenFromGroups: true,
    load: async () => (await import('./commands/gen-tx-payload.js')).genTxPayloadCommand
  }
];

const allManifestEntries: CommandManifestEntry[] = [
  ...HELP_GROUPS.flatMap((g) => g.commands),
  ...UNGROUPED_COMMANDS
];

const manifestByToken = new Map<string, CommandManifestEntry>();
for (const entry of allManifestEntries) {
  manifestByToken.set(entry.name, entry);
  for (const alias of entry.aliases ?? []) {
    manifestByToken.set(alias, entry);
  }
}

const DEPRECATED_ALIAS_TARGETS: Record<string, string> = {
  portfolio: 'account',
  address: 'account',
  lookup: 'account',
  alias: 'account',
  'gen-list-id': 'account',
  tools: 'dev',
  tool: 'dev',
  resources: 'dev',
  docs: 'dev',
  skills: 'dev',
  'gen-pub-key': 'dev',
  config: 'settings'
};

// Register lightweight stub commands so `bb --help` and unknown-command
// detection work with 0 command modules loaded.
const stubByName = new Map<string, Command>();
for (const entry of allManifestEntries) {
  const stub = new Command(entry.name).description(entry.description);
  if (entry.aliases) {
    for (const alias of entry.aliases) stub.alias(alias);
  }
  stubByName.set(entry.name, stub);
  program.addCommand(stub);
}

// ── v2 deprecated aliases ────────────────────────────────────────────────────
const portfolioAlias = makeDeprecatedAlias({
  oldName: 'portfolio',
  newPath: 'bb account',
  description: 'Deprecated — use `bb account` instead.',
  forward: (args) => ['account', ...args],
  target: program
});
const addressAlias = makeDeprecatedAlias({
  oldName: 'address',
  newPath: 'bb account',
  description: 'Deprecated — `convert` / `validate` are now `bb account convert` / `bb account validate`.',
  forward: (args) => ['account', ...args],
  target: program
});
const lookupAlias = makeDeprecatedAlias({
  oldName: 'lookup',
  newPath: 'bb account lookup',
  description: 'Deprecated — use `bb account lookup` instead.',
  forward: (args) => ['account', 'lookup', ...args],
  target: program
});
const aliasAlias = makeDeprecatedAlias({
  oldName: 'alias',
  newPath: 'bb account alias',
  description: 'Deprecated — use `bb account alias` instead.',
  forward: (args) => ['account', 'alias', ...args],
  target: program
});
const genListIdAlias = makeDeprecatedAlias({
  oldName: 'gen-list-id',
  newPath: 'bb account gen-list-id',
  description: 'Deprecated — use `bb account gen-list-id` instead.',
  forward: (args) => ['account', 'gen-list-id', ...args],
  target: program
});

program.addCommand(portfolioAlias);
program.addCommand(addressAlias);
program.addCommand(lookupAlias);
program.addCommand(aliasAlias);
program.addCommand(genListIdAlias);

const toolsAlias = makeDeprecatedAlias({
  oldName: 'tools',
  newPath: 'bb dev tools list',
  description: 'Deprecated — use `bb dev tools list` instead.',
  forward: (args) => ['dev', 'tools', 'list', ...args],
  target: program
});
const toolAlias = makeDeprecatedAlias({
  oldName: 'tool',
  newPath: 'bb dev tools call',
  description: 'Deprecated — use `bb dev tools call <name>` instead.',
  forward: (args) => ['dev', 'tools', 'call', ...args],
  target: program
});
const resourcesAlias = makeDeprecatedAlias({
  oldName: 'resources',
  newPath: 'bb dev resources',
  description: 'Deprecated — use `bb dev resources` instead.',
  forward: (args) => ['dev', 'resources', ...args],
  target: program
});
const docsAlias = makeDeprecatedAlias({
  oldName: 'docs',
  newPath: 'bb dev docs',
  description: 'Deprecated — use `bb dev docs` instead.',
  forward: (args) => ['dev', 'docs', ...args],
  target: program
});
const skillsAlias = makeDeprecatedAlias({
  oldName: 'skills',
  newPath: 'bb dev skills',
  description: 'Deprecated — use `bb dev skills` instead.',
  forward: (args) => ['dev', 'skills', ...args],
  target: program
});
const genPubKeyAlias = makeDeprecatedAlias({
  oldName: 'gen-pub-key',
  newPath: 'bb dev gen-pub-key',
  description: 'Deprecated — use `bb dev gen-pub-key` instead.',
  forward: (args) => ['dev', 'gen-pub-key', ...args],
  target: program
});

program.addCommand(toolsAlias);
program.addCommand(toolAlias);
program.addCommand(resourcesAlias);
program.addCommand(docsAlias);
program.addCommand(skillsAlias);
program.addCommand(genPubKeyAlias);

const configAlias = makeDeprecatedAlias({
  oldName: 'config',
  newPath: 'bb settings',
  description: 'Deprecated — use `bb settings` instead.',
  forward: (args) => ['settings', ...args],
  target: program
});
program.addCommand(configAlias);

const loadedCommands = new Map<string, Command>();

async function ensureCommandLoaded(nameOrAlias: string): Promise<Command | undefined> {
  const entry = manifestByToken.get(nameOrAlias);
  if (!entry) return undefined;
  const existing = loadedCommands.get(entry.name);
  if (existing) return existing;

  const realCmd = await entry.load();
  loadedCommands.set(entry.name, realCmd);

  // Attach lazy `build` (and `build-v2`) aliases on standard commands so
  // `bb vault --help` displays `build` and `bb vault build` loads `build.js`
  // only when invoked.
  const buildSubtype = STANDARD_BUILD_ALIASES[entry.name];
  if (buildSubtype && !realCmd.commands.some((c) => c.name() === 'build')) {
    realCmd.addCommand(
      makeBuildAlias(buildSubtype, async () => {
        const buildCmd = await ensureCommandLoaded('build');
        if (!buildCmd) throw new Error('Internal error: failed to load build command');
        return buildCmd;
      })
    );
  }
  if (entry.name === 'pay-requests' && !realCmd.commands.some((c) => c.name() === 'build-v2')) {
    realCmd.addCommand(
      makeBuildAlias('payment-request-v2', async () => {
        const buildCmd = await ensureCommandLoaded('build');
        if (!buildCmd) throw new Error('Internal error: failed to load build command');
        return buildCmd;
      }).name('build-v2')
    );
  }

  // Replace the lightweight stub in-place on `program` so command order is preserved.
  const cmds = (program as any).commands as Command[];
  const idx = cmds.findIndex((c) => c.name() === entry.name);
  if (idx >= 0) {
    (realCmd as any).parent = program;
    cmds[idx] = realCmd;
  } else {
    program.addCommand(realCmd);
  }

  enableSuggestionsTreeWide(realCmd);
  configureCommandErrors(realCmd);
  return realCmd;
}

async function ensureAllCommandsLoaded(): Promise<void> {
  await Promise.all(allManifestEntries.map((entry) => ensureCommandLoaded(entry.name)));
}

const cliAliasCommand = new Command('cli')
  .description('Deprecated alias: every command is now top-level. `bb cli <cmd>` → `bb <cmd>`.')
  .helpOption(false)
  .allowUnknownOption()
  .allowExcessArguments()
  .argument('[args...]', 'Forwarded to the corresponding top-level command')
  .action(async (args: string[]) => {
    if (!args || args.length === 0) {
      emitDeprecation('bb cli', 'bb <cmd>');
      program.outputHelp();
      return;
    }
    emitDeprecation(`bb cli ${args[0]}`, `bb ${args[0]}`);
    await loadCommandsForArgv(args);
    const unknownForwarded = detectUnknownSubcommand(program, args);
    if (unknownForwarded) {
      const formatted = formatUnknownSubcommandError(unknownForwarded);
      emitError(new Error(formatted.message), {
        code: BBErrorCode.INVALID_INPUT,
        meta: formatted.details as unknown as Record<string, unknown>,
        hint: formatted.hint,
        condensed: args.includes('--condensed') || process.argv.includes('--condensed'),
        exitCode: 1
      });
    }
    await program.parseAsync(args, { from: 'user' });
  });
program.addCommand(cliAliasCommand);

enableSuggestionsTreeWide(program);

// ── Grouped --help override ──────────────────────────────────────────────────
program.configureHelp({
  formatHelp: (cmd, helper) => {
    const isRoot = cmd === program;
    if (!isRoot) {
      return defaultFormatHelp(cmd, helper);
    }

    const sections: string[] = [];
    sections.push(`Usage: ${helper.commandUsage(cmd)}`);
    const desc = helper.commandDescription(cmd);
    if (desc) sections.push('', wrapText(desc, HELP_WIDTH, ''));

    const optList = helper.visibleOptions(cmd);
    if (optList.length > 0) {
      sections.push('', 'Options:');
      for (const opt of optList) {
        sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
      }
    }

    const visibleByName = new Map<string, Command>();
    for (const c of helper.visibleCommands(cmd)) visibleByName.set(c.name(), c);

    sections.push('', 'Commands:');
    for (const group of HELP_GROUPS) {
      const groupVisible = group.commands.filter((entry) => visibleByName.has(entry.name));
      if (groupVisible.length === 0) continue;
      sections.push('', `  ${group.title}:`);
      for (const entry of groupVisible) {
        sections.push(renderRow(entry.term, entry.description, 4, TERM_COL - 2));
      }
    }

    return sections.join('\n') + '\n';
  }
});

function defaultFormatHelp(cmd: Command, helper: any): string {
  const sections: string[] = [];
  sections.push(`Usage: ${helper.commandUsage(cmd)}`);
  const desc = helper.commandDescription(cmd);
  if (desc) sections.push('', wrapText(desc, HELP_WIDTH, ''));

  const argList = helper.visibleArguments(cmd);
  if (argList.length > 0) {
    sections.push('', 'Arguments:');
    for (const arg of argList) {
      sections.push(renderRow(helper.argumentTerm(arg), helper.argumentDescription(arg), 2));
    }
  }

  const optList = helper.visibleOptions(cmd);
  const requiredOpts = optList.filter((o: any) => o.mandatory);
  const optionalOpts = optList.filter((o: any) => !o.mandatory);

  if (requiredOpts.length > 0) {
    sections.push('', 'Required:');
    for (const opt of requiredOpts) {
      sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
    }
  }
  if (optionalOpts.length > 0) {
    sections.push('', 'Options:');
    for (const opt of optionalOpts) {
      sections.push(renderRow(helper.optionTerm(opt), helper.optionDescription(opt), 2));
    }
  }

  const subList = helper.visibleCommands(cmd);
  if (subList.length > 0) {
    sections.push('', 'Commands:');
    for (const sub of subList) {
      sections.push(renderRow(helper.subcommandTerm(sub), helper.subcommandDescription(sub), 2));
    }
  }

  return sections.join('\n') + '\n';
}

function extractCommandTree(cmd: Command): any {
  const args = (cmd as any)._args?.map((a: any) => ({
    name: a.name(),
    required: a.required,
    description: a.description
  })) || [];

  const options = cmd.options.map((o: any) => ({
    flags: o.flags,
    description: o.description,
    defaultValue: o.defaultValue
  }));

  const subcommands = cmd.commands.map((sub: Command) => extractCommandTree(sub));

  return {
    name: cmd.name(),
    description: cmd.description(),
    ...(args.length > 0 ? { arguments: args } : {}),
    ...(options.length > 0 ? { options } : {}),
    ...(subcommands.length > 0 ? { subcommands } : {})
  };
}

function reportFatal(err: unknown): void {
  if (process.env.BB_DEBUG === '1' && err instanceof Error && err.stack) {
    process.stderr.write(err.stack + '\n');
  }
  emitError(err, { condensed: process.argv.includes('--condensed') });
}
process.on('uncaughtException', reportFatal);
process.on('unhandledRejection', reportFatal);

function configureCommandErrors(command: Command): void {
  command.configureOutput({ writeErr: () => {} });
  command.exitOverride((err) => {
    if (err.exitCode === 0) process.exit(0);
    emitError(err, { code: 'invalid_input', condensed: process.argv.includes('--condensed') });
  });
  for (const child of command.commands) configureCommandErrors(child);
}
configureCommandErrors(program);

function findFirstPositionalTokens(userArgs: string[]): string[] {
  const tokens: string[] = [];
  for (const arg of userArgs) {
    if (arg === '--') break;
    if (arg.startsWith('-')) continue;
    tokens.push(arg);
    if (tokens.length >= 2) break;
  }
  return tokens;
}

async function loadCommandsForArgv(userArgs: string[]): Promise<void> {
  const [first, second] = findFirstPositionalTokens(userArgs);
  if (!first) return;

  if (first === 'help') {
    if (second) {
      const target = DEPRECATED_ALIAS_TARGETS[second] ?? second;
      await ensureCommandLoaded(target);
    }
    return;
  }

  if (first === 'cli') {
    if (second) {
      const target = DEPRECATED_ALIAS_TARGETS[second] ?? second;
      if (target === 'completion') {
        await ensureAllCommandsLoaded();
      } else {
        await ensureCommandLoaded(target);
      }
    }
    return;
  }

  if (first === 'completion') {
    await ensureAllCommandsLoaded();
    return;
  }

  const aliasedTarget = DEPRECATED_ALIAS_TARGETS[first];
  if (aliasedTarget) {
    await ensureCommandLoaded(aliasedTarget);
    return;
  }

  await ensureCommandLoaded(first);
}

async function main(): Promise<void> {
  const userArgs = process.argv.slice(2);

  // Fast path: no args or only global --quiet/-q → show grouped help without
  // loading any of the 45+ command modules.
  const onlyGlobalFlags = userArgs.every((a) => a === '--quiet' || a === '-q');
  if (userArgs.length === 0 || onlyGlobalFlags) {
    program.outputHelp();
    process.exit(0);
  }

  // Fast path: root `--help` / `-h` / `--version` / `-V` with no positional command.
  const positional = findFirstPositionalTokens(userArgs);
  if (positional.length === 0 && !userArgs.includes('--help-json')) {
    if (userArgs.includes('-V') || userArgs.includes('--version')) {
      process.stdout.write(`${cliVersion}\n`);
      process.exit(0);
    }
    if (userArgs.includes('-h') || userArgs.includes('--help')) {
      program.outputHelp();
      process.exit(0);
    }
  }

  // --help-json: scoped (`bb vault --help-json`) loads ONLY the target command;
  // unscoped (`bb --help-json`) loads the full tree.
  if (userArgs.includes('--help-json')) {
    if (positional.length > 0) {
      await loadCommandsForArgv(userArgs);
    } else {
      await ensureAllCommandsLoaded();
    }
    const scope = resolveHelpJsonScope(program, userArgs);
    const target = scope[scope.length - 1];
    const tree = target
      ? { path: scope.map((c) => c.name()).join(' '), commands: [extractCommandTree(target)] }
      : { commands: program.commands.map((cmd) => extractCommandTree(cmd)) };
    const pretty = !!process.stdout.isTTY;
    const json = JSON.stringify(tree, null, pretty ? 2 : 0) + '\n';
    if (!process.stdout.write(json)) {
      await new Promise<void>((resolve) => process.stdout.once('drain', () => resolve()));
    }
    process.exit(0);
  }

  // Normal single-command dispatch: dynamically load ONLY the invoked command.
  await loadCommandsForArgv(userArgs);

  const unknown = detectUnknownSubcommand(program, userArgs);
  if (unknown) {
    const formatted = formatUnknownSubcommandError(unknown);
    emitError(new Error(formatted.message), {
      code: BBErrorCode.INVALID_INPUT,
      meta: formatted.details as unknown as Record<string, unknown>,
      hint: formatted.hint,
      condensed: userArgs.includes('--condensed'),
      exitCode: 1
    });
  }

  await program.parseAsync();
}

main().catch(reportFatal);
