# BitBadges SDK

**Experimental local lifecycle checks:** isolated scenario assertions, not product certification. Seven product families have shipped references; other standards explicitly lack reference coverage. See [supported scope and usage](packages/bitbadgesjs-sdk/docs/runbooks/local-lifecycle.md).

**Experimental evaluations — not a source of truth.** These checks provide
limited diagnostic and comparison signals. A passing score is not proof of
correctness, security, production readiness, or successful real-agent behavior.
Use independent review and scenario-specific verification for those decisions.
Run evaluations on demand; they must not run on PRs, pushes, or schedules.

Revisit this label only after independently reviewing the oracles, testing known
good and bad outcomes, and establishing repeated live-model baselines with
measured coverage and error rates. Document that evidence and an explicit
maintainer decision before changing the label; it does not expire automatically.


The official TypeScript SDK for BitBadges — the most feature-rich tokenization standard built on Cosmos SDK.

## Overview

The BitBadges SDK provides all the tools needed to interact with the BitBadges blockchain, API, and indexer. Build tokenization applications with 20+ compliance primitives, time-dependent balances, and full EVM compatibility — all without writing smart contracts.

```bash
npm install bitbadges
```

## Key Features

- **Transaction Building** — Create and broadcast transactions to the BitBadges blockchain
- **API Integration** — Query collections, balances, approvals, and user data
- **Type Safety** — Full TypeScript support with comprehensive type definitions
- **Balance Management** — Handle complex balance operations with time-dependent ownership
- **Approval Logic** — Work with multi-tiered approval systems (collection, sender, recipient)
- **Address Handling** — Support for Cosmos, Ethereum, Bitcoin, and Solana addresses
- **Metadata Management** — Fetch and manage on-chain and off-chain metadata

## Quick Start

```typescript
import { BitBadgesAPI } from 'bitbadges';

// Initialize the API client (convertFunction defaults to BigIntify)
const api = new BitBadgesAPI({
  apiKey: 'your-api-key',
  apiUrl: 'https://api.bitbadges.io'
});

// Fetch a collection
const collection = await api.getCollection('1');

// Check balances
const balances = await api.getBalanceByAddress('1', 'bb1...');
```

## Documentation

- **Full SDK Documentation**: [docs.bitbadges.io](https://docs.bitbadges.io)
- **SDK Package Reference**: [packages/bitbadgesjs-sdk/README.md](packages/bitbadgesjs-sdk/README.md)
- **API Reference**: [docs.bitbadges.io/for-developers/bitbadges-api/api](https://docs.bitbadges.io/for-developers/bitbadges-api/api)
- **AI Agent Guide**: [packages/bitbadgesjs-sdk/AI_AGENT_GUIDE.md](packages/bitbadgesjs-sdk/AI_AGENT_GUIDE.md)
- **Broadcasting Transactions**: [Create and Broadcast Txs](https://docs.bitbadges.io/for-developers/bitbadges-blockchain/create-and-broadcast-txs)

## Reference Implementations & Examples

- [BitBadges Blockchain (`bitbadgeschain`)](https://github.com/BitBadges/bitbadgeschain) — Cosmos SDK chain and protocol implementation
- [Builder Agent Examples](packages/bitbadgesjs-sdk/examples/builder-agent) — Programmatic AI builder examples using the SDK

## Core Concepts

### Collections & Tokens

Collections are the top-level entity containing tokens with shared configuration:
- Manager controls and permissions
- Collection-wide approval rules
- Metadata and supply settings

### Multi-Tiered Approvals

Every transfer must satisfy three levels of approval:
1. **Collection-level** — Issuer-defined rules (compliance, KYC, restrictions)
2. **Sender-level** — Outgoing transfer approvals (listings, delegations)
3. **Recipient-level** — Incoming transfer approvals (bids, subscriptions)

### Time-Dependent Balances

Balances include ownership time ranges — enabling native vesting, auto-expiring subscriptions, and time-locked ownership without future transactions.

```typescript
interface Balance {
  amount: bigint;
  tokenIds: UintRange[];      // Which tokens
  ownershipTimes: UintRange[]; // When owned (UNIX ms)
}
```

## Broadcasting Transactions

```typescript
import { generatePostBodyBroadcast, generateEndpointBroadcast } from 'bitbadges';

const postOptions = {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: generatePostBodyBroadcast(signedTx),
};

const response = await fetch(
  `${nodeUrl}${generateEndpointBroadcast()}`,
  postOptions
);
```

For most use cases, consider using the helper broadcast tool at [bitbadges.io/dev/broadcast](https://bitbadges.io/dev/broadcast).

## Local Development

The SDK package lives under `packages/bitbadgesjs-sdk/`:

```bash
cd packages/bitbadgesjs-sdk
bun install --frozen-lockfile
bun run test
bun run build
```

## Links

- **Documentation**: [docs.bitbadges.io](https://docs.bitbadges.io)
- **Website**: [bitbadges.io](https://bitbadges.io)
- **GitHub**: [github.com/bitbadges/bitbadgesjs](https://github.com/bitbadges/bitbadgesjs)
- **npm**: [npmjs.com/package/bitbadges](https://www.npmjs.com/package/bitbadges)

## Contact

For questions or support: **trevor@bitbadges.io**

## License

MIT License - see [LICENSE](LICENSE) for details.
