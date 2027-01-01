import type { Command } from 'commander';

export interface CommandManifestEntry {
  name: string;
  aliases?: string[];
  term: string;
  description: string;
  load: () => Promise<Command>;
}

export interface HelpGroupManifest {
  title: string;
  commands: CommandManifestEntry[];
}

export const STANDARD_BUILD_ALIASES: Record<string, string> = {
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

export const DEPRECATED_ALIAS_TARGETS: Record<string, string> = {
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

export function createHelpGroups(program: Command): HelpGroupManifest[] {
  return [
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
          description: "Environment + connectivity health check. Verifies Node/SDK/config/API key/MCP bin/session integrity. Pass --with-preview to also probe the indexer's shareable-preview upload + fetch roundtrip.",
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
          description: 'End-user surface for the Subscriptions standard (v1 + v2) — list tiers, check status, verify access, claim/gift, enable/cancel renewal, schedule plan changes, and assign B2B team seats. Build new via `bb build subscription`.',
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
}

export const UNGROUPED_COMMANDS: CommandManifestEntry[] = [
  {
    name: 'sign-with-browser',
    term: 'sign-with-browser [options] [input]',
    description: 'Browser-bridge personal sign for any message.',
    load: async () => (await import('./commands/sign-with-browser.js')).signWithBrowserCommand
  },
  {
    name: 'gen-tx-payload',
    term: 'gen-tx-payload [options] [input]',
    description: 'Convert msg JSON → SignDoc / EVM tx ready for an external signer.',
    load: async () => (await import('./commands/gen-tx-payload.js')).genTxPayloadCommand
  }
];
