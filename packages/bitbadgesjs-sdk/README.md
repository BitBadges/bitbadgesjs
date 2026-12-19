# BitBadges SDK

**Experimental local lifecycle checks:** isolated scenario assertions, not product certification. Seven product families have shipped references; other standards explicitly lack reference coverage. See [supported scope and usage](https://github.com/BitBadges/bitbadgesjs/blob/main/packages/bitbadgesjs-sdk/docs/runbooks/local-lifecycle.md).

**Experimental evaluations — not a source of truth.** These checks provide
limited diagnostic and comparison signals. A passing score is not proof of
correctness, security, production readiness, or successful real-agent behavior.
Use independent review and scenario-specific verification for those decisions.
Run evaluations on demand; they must not run on PRs, pushes, or schedules.

Revisit this label only after independently reviewing the oracles, testing known
good and bad outcomes, and establishing repeated live-model baselines with
measured coverage and error rates. Document that evidence and an explicit
maintainer decision before changing the label; it does not expire automatically.


The official TypeScript SDK for interacting with the BitBadges blockchain, API, and indexer.

[![npm version](https://badge.fury.io/js/bitbadges.svg)](https://www.npmjs.com/package/bitbadges)

> Previously published as `bitbadgesjs-sdk`. If you have old imports or install commands referencing that name, update them to `bitbadges`.

## Installation

For the v35 release, see the [coordinated rollout runbook](https://github.com/BitBadges/bitbadgesjs/blob/main/docs/runbooks/v35-downstream-rollout.md)
for gas defaults, explicit signing overrides, and nonce-based ETH proof tracker queries.

```bash
npm install bitbadges
# or
bun add bitbadges
```

## AI agents — start with the CLI

Use `bb` as the primary entry point, including native Cosmos commands. An SDK-only installation exposes SDK commands through `bitbadges-cli`. Start with `bb --help-json`, `bb build --help`, and `bb dev skills`; load detailed instructions with `bb dev skills <id>`. Use a shipped preset and its JSON input, then check, simulate, and choose an authorized signing path. See [AI Agent Guide](https://github.com/BitBadges/bitbadgesjs/blob/main/packages/bitbadgesjs-sdk/AI_AGENT_GUIDE.md) for browser signing, agent-owned wallets, confirmation and recovery constraints.

MCP and programmatic APIs are optional integrations. The CLI does not require an LLM-provider API key. The following sections describe those integrations.

### 1. Programmatic agent (BYO Anthropic key)

Scriptable from Node / TypeScript. You bring your own Anthropic API key; BitBadges never sees it.

```bash
npm install bitbadges @anthropic-ai/sdk
export ANTHROPIC_API_KEY=sk-...
```

```ts
import { BitBadgesBuilderAgent } from 'bitbadges/builder/agent';

const agent = new BitBadgesBuilderAgent({ anthropicKey: process.env.ANTHROPIC_API_KEY });
const result = await agent.build('create a subscription token for $10/month');
console.log(result.transaction);
```

Supports OAuth tokens (`anthropicAuthToken` or `ANTHROPIC_OAUTH_TOKEN` env), a
BitBadges API key for query/search tools (`bitbadgesApiKey` or `BITBADGES_API_KEY`
env), skills filter, system prompt additions, hooks, pluggable session store,
typed errors, cost reporting, image placeholder substitution, health checks,
and a `/internals` escape hatch for DIY loops.

Examples: [`examples/builder-agent/`](https://github.com/BitBadges/bitbadgesjs/tree/main/packages/bitbadgesjs-sdk/examples/builder-agent). Full guide:
<https://docs.bitbadges.io/for-developers/ai-agents/programmatic-agent>

### 2. MCP builder (Claude Desktop / Cursor / Claude Code)

Zero-code path for human-in-the-loop builds. Point your MCP client at the
bundled `bitbadges-builder` stdio server:

```bash
claude mcp add bitbadges-builder -- bitbadges-builder
```

Full walkthrough, tool reference, and skill instructions:
<https://docs.bitbadges.io/for-developers/ai-agents/builder-tools>

### 3. Hand-rolled transactions via SDK classes

For non-AI workflows, import the message builders directly — see the Quick Start below.

The package ships these bins:
- `bitbadges` / `bitbadges-cli` / `bb` — CLI for builds, standard actions, checks,
  simulation, signing requests, API access and developer discovery.
  Run `bitbadges-cli --help-json` for the installed command tree.
- `bitbadges-builder` — the stdio MCP server (entry point: `src/builder/index.ts`)

## CLI authentication (headless / agentic)

For endpoints that require a user-scoped session (anything gated by
`Full Access` on the indexer), `bitbadges-cli auth` runs the Blockin
challenge → verify dance and persists the resulting cookie under
`~/.bitbadges/auth.json` (mode 0600), keyed by network + address.
Subsequent `api` calls opt in via `--with-session`.

The flow is **wallet-agnostic** — the CLI never touches a private key.
The signature comes from any external producer: the chain binary's
`bitbadgeschaind sign-arbitrary` (recommended for headless agents),
MetaMask / Keplr (paste-in), a hardware wallet, a custodial signer.

```bash
# 1. Fetch a challenge (saves nonce locally for the verify step)
bitbadges-cli auth challenge --address bb1...

# 2. Sign the printed message with whatever signer you have. Headless
#    Cosmos example using the chain binary:
bitbadgeschaind sign-arbitrary mykey "$(bitbadges-cli auth challenge --address bb1...)"

# 3. Post the signature — stores the session cookie
bitbadges-cli auth login \
  --address bb1... \
  --signature <hex|base64> \
  --public-key <b64>      # required for Cosmos addresses

# 4. Make authenticated requests
bitbadges-cli api accounts get-account --body '{"address":"bb1..."}' --with-session
```

Other subcommands: `auth status [--check]`, `auth use <addr>`,
`auth whoami`, `auth logout [--all]`, `auth path`. 2FA accounts pass
`--2fa <totp>` (or `--2fa-backup <code>`) to `auth login`. Multi-account
support is built in — store as many addresses as you want, switch via
`auth use`. Full reference:
<https://docs.bitbadges.io/for-developers/cli/auth-commands>

## CLI verbs for the agent loop

Three verbs cover the build → ship → confirm loop:

```bash
# 1. Build (deterministic, flag-driven)
bitbadges-cli build vault --backing-coin USDC --name "..." \
    --image https://... --description "..." --json-only > vault.json

# 2. Dry-run before spending (NEW: deploy --dry-run)
#    Calls simulate; never broadcasts. Exits non-zero on rejection.
bitbadges-cli deploy vault.json --burner --dry-run --manager bb1... --mainnet

# 3. Real deploy
bitbadges-cli deploy vault.json --burner --manager bb1... --mainnet --format json

# 4. Confirm it landed (NEW: tx wait)
#    Hits chain LCD; falls through to EVM RPC for keccak256 hashes.
bitbadges-cli tx wait $TXHASH --mainnet --timeout 60 --format json

# 5. Plain-English audit of what was built (NEW: explain --format json)
bitbadges-cli explain vault.json --format json
```

Discovery without per-route wrappers:

```bash
bitbadges-cli api --search swap                       # list matching routes
bitbadges-cli api assets estimate-swap --schema       # route shape, no API call
```

Pipe-friendly: pass `--quiet` (or `BB_QUIET=1`) to silence stderr
commentary across every command.

## Output envelope

The `tx`, `explain`, and `api --search` verbs (with broader rollout
to follow) emit a uniform JSON envelope on `--format json` (the
default for non-TTY pipes):

```json
{
  "ok": true,
  "data": { ... },
  "warnings": [],
  "hint": "optional next-step suggestion",
  "error": null
}
```

On error: `{ok: false, data: null, error: {code, message, details?}, hint?}`.
Common failure modes (auth-rejected, 401/403, tx-wait-timeout, deploy
insufficient-funds) populate `hint` with a one-liner that points at
the recovery action — designed to cut agent retry loops in half.

## Quick Start

### 1. Initialize the API Client

```typescript
import { BitBadgesAPI, BigIntify } from 'bitbadges';

const api = new BitBadgesAPI({
  convertFunction: BigIntify,
  apiKey: 'your-api-key', // Get from https://bitbadges.io/developer
  apiUrl: 'https://api.bitbadges.io' // Optional, defaults to production
});
```

### 2. Fetch a Collection

```typescript
const response = await api.getCollections({
  collectionsToFetch: [
    {
      collectionId: '1',
      metadataToFetch: {
        tokenIds: [{ start: 1n, end: 10n }]
      }
    }
  ]
});

const collection = response.collections[0];
console.log('Name:', collection?.getCollectionMetadata()?.name);
```

### 3. Check a User's Balance

```typescript
const balance = await api.getBalanceByAddress(
  '1',           // collectionId
  'bb1abc...',   // address
  {}
);

console.log('Token IDs:', balance.balances.map(b => b.tokenIds));
console.log('Amounts:', balance.balances.map(b => b.amount));
```

### 4. Get Token Activity

```typescript
const activity = await api.getTokenActivity('1', '1', { bookmark: '' });

for (const item of activity.activity) {
  console.log(`${item.from} -> ${item.to}: ${item.balances}`);
}
```

## Browser vs Node.js Usage

The SDK works in both browser and Node.js environments. Environment detection is handled automatically.

### Node.js

```typescript
// API key can be set via environment variable
process.env.BITBADGES_API_KEY = 'your-api-key';

const api = new BitBadgesAPI({
  convertFunction: BigIntify
  // apiKey will be read from BITBADGES_API_KEY env var
});
```

### Browser

```typescript
// In browsers, you MUST pass the apiKey explicitly
const api = new BitBadgesAPI({
  convertFunction: BigIntify,
  apiKey: 'your-api-key' // Required in browser - no env var access
});
```

> **Note**: The SDK uses defensive checks (`typeof process !== 'undefined'`) to support both environments. No polyfills needed.

## Network configuration

The SDK ships preset network configs (`mainnet`, `testnet`, `local`) used by `BitBadgesSigningClient` and the CLI's `--testnet` / `--local` flags.

**Testnet is temporarily offline as of 2026-04-25** to reduce hosting costs. In the meantime, BitBadges **mainnet operates as a chaosnet** — fully live, but safe to experiment on. Network gas fees can be set to zero while activity is low, and you can transact with worthless tokens like CHAOS instead of real-value assets. Point your code at `network: 'mainnet'` to test contracts, transactions, and integrations on the live network without spending anything real — just choose your assets accordingly.

Selecting `network: 'testnet'`, passing `--testnet`, or setting `network = testnet` in `~/.bitbadges/config.json` will throw a clear error nudging you toward mainnet. All testnet URLs and chain IDs are preserved in the config so the network can be revived by flipping a single `disabled` flag. If you're running a private chain at the testnet chain ID for local development, set `BITBADGES_TESTNET_OFFLINE=false` in your environment to bypass the assertion. See [docs.bitbadges.io](https://docs.bitbadges.io/for-developers/bitbadges-blockchain/testnet-mode) for full details.

## Core Concepts

### Number Types

The SDK uses a flexible `NumberType` system supporting `bigint`, `number`, and `string` to handle large blockchain values safely.

```typescript
import { BigIntify, Stringify, Numberify } from 'bitbadges';

// Always use BigIntify for large numbers (recommended)
const collectionId = BigIntify('12345678901234567890');

// Stringify for JSON serialization
const idString = Stringify(12345678901234567890n);

// Numberify only for small, safe integers
const smallNum = Numberify('100');
```

### Type System

The SDK has three type layers:

| Type | Example | Use Case |
|------|---------|----------|
| **Interface** (`iType`) | `iBalance<bigint>` | Type annotations, function parameters |
| **Class** | `Balance` | Most SDK operations - has utility methods |
| **Proto** | `proto.Balance` | Blockchain serialization (strings only) |

```typescript
import { Balance, UintRange } from 'bitbadges';

// Create instances with classes
const balance = new Balance({
  amount: 100n,
  tokenIds: [{ start: 1n, end: 10n }],
  ownershipTimes: [{ start: 1n, end: 1000n }]
});

// Convert between number types
const stringBalance = balance.convert(Stringify);

// Convert to proto for blockchain
const protoBalance = balance.toProto();
```

## Common Patterns

### Pagination

```typescript
let bookmark = '';
let hasMore = true;

while (hasMore) {
  const response = await api.getTokenActivity('1', '1', { bookmark });

  // Process results
  console.log(response.activity);

  // Get next page
  hasMore = response.pagination.hasMore;
  bookmark = response.pagination.bookmark;
}
```

### Error Handling

```typescript
try {
  const response = await api.getCollections({ collectionsToFetch: [{ collectionId: '1' }] });
} catch (error) {
  if (error.errorMessage) {
    console.error('API Error:', error.errorMessage);
  }
  if (error.unauthorized) {
    console.error('Authentication required');
  }
}
```

### Address Utilities

```typescript
import { convertToBitBadgesAddress, isAddressValid } from 'bitbadges';

// Validate a BitBadges address
const isValid = isAddressValid('bb1abc...');

// Convert to BitBadges format (bb-prefixed only)
const bbAddress = convertToBitBadgesAddress('bb1abc...');
```

## Module Structure

```
bitbadges/
├── core/           # Balance, UintRange, Approvals, Permissions
├── api-indexer/    # BitBadgesAPI client and response types
├── transactions/   # Message builders (MsgTransferTokens, etc.)
├── address-converter/  # Address utilities
├── interfaces/     # TypeScript type definitions
├── proto/          # Protocol buffer types
├── common/         # Number conversion utilities
└── gamm/           # AMM pool utilities
```

### Key Exports

```typescript
// API Client
import { BitBadgesAPI } from 'bitbadges';

// Number Conversion
import { BigIntify, Stringify, Numberify } from 'bitbadges';

// Core Classes
import { Balance, UintRange, Transfer, CollectionApproval } from 'bitbadges';

// Address Utilities
import { convertToBitBadgesAddress, isAddressValid } from 'bitbadges';

// Transaction Messages
import { MsgTransferTokens, MsgCreateCollection } from 'bitbadges';
```

## Version Compatibility

| BitBadges Chain | SDK Version | Status |
|-----------------|-------------|--------|
| v35+            | 0.45.x      | Current |
| v25             | 0.30.x      | Legacy |
| v24             | 0.29.x      | Legacy |
| v23             | 0.28.x      | Legacy |
| v22             | 0.27.x      | Legacy |
| v21             | 0.26.x      | Legacy |
| v20             | 0.25.x      | Legacy |
| v19             | 0.24.x      | Legacy |
| v18             | 0.23.x      | Legacy |
| v16             | 0.21.x      | Legacy |
| v14-15          | 0.20.x      | Legacy |
| v13             | 0.19.x      | Legacy |
| v12             | 0.18.x      | Legacy |

```bash
# Install the latest SDK release
npm install bitbadges@^0.45.0
```

## Troubleshooting

### "BigInt is not defined"
Ensure you're running Node.js 10.4+ or a modern browser. BigInt is required.

### Precision loss with large numbers
Always use `BigIntify` instead of `Numberify` for collection IDs and token IDs.

### Browser: "process is not defined"
This shouldn't occur - the SDK checks for `process` existence. If it does, ensure you're using the latest SDK version.

### API authentication errors
- Verify your API key at https://bitbadges.io/developer
- In browsers, pass `apiKey` explicitly (env vars don't work)
- For authenticated endpoints, use `api.setAccessToken(token)`

### Transaction failures
1. Always simulate first: `await api.simulateTx(payload)`
2. Verify account has sufficient balance for fees
3. Check sequence number is correct

## Additional Resources

- **Detailed Patterns & Examples**: See [AI_AGENT_GUIDE.md](https://github.com/BitBadges/bitbadgesjs/blob/main/packages/bitbadgesjs-sdk/AI_AGENT_GUIDE.md) for comprehensive patterns
- **API Documentation**: https://docs.bitbadges.io/for-developers/bitbadges-api/api
- **GitHub**: https://github.com/bitbadges/bitbadgesjs
- **Broadcast Helper**: https://bitbadges.io/dev/broadcast

### Reference Implementations & Examples

- [BitBadges Blockchain (`bitbadgeschain`)](https://github.com/BitBadges/bitbadgeschain) - Cosmos SDK chain and protocol implementation
- [Builder Agent Examples](https://github.com/BitBadges/bitbadgesjs/tree/main/packages/bitbadgesjs-sdk/examples/builder-agent) - Programmatic AI builder examples

## License

See [LICENSE](https://github.com/BitBadges/bitbadgesjs/blob/main/LICENSE) for details.
