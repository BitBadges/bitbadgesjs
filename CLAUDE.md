# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

BitBadges JS is the TypeScript SDK monorepo for BitBadges.
Covers API clients, tx signing, addresses, proto, builder MCP, and bb CLI.

Short maintainer map for day-to-day repo work.

## Repository Layout

- packages/bitbadgesjs-sdk/ only package; run install/build/test there
- .github/workflows/: test.yml, codeql-analysis.yml, genapi.yml, publish.yml, agent-evals.yml, agent-lifecycle.yml

- no root package.json; do not invent root workspace scripts

### SDK source (packages/bitbadgesjs-sdk/src/)

- api-indexer/, transactions/, signing/, proto/, address-converter/
- core/, builder/ (MCP bitbadges-builder), cli/ (bb), blockin/
- eip712/, gamm/, common/, interfaces/, node-rest-api/

## Common Development Commands

Run from packages/bitbadgesjs-sdk. Prefer Bun (CI: oven-sh/setup-bun + frozen-lockfile).

- bun install --frozen-lockfile
- bun run build | clean | prepare
- bun run test | test:ci | test:unit | test:integration | format
- bun test scripts/related-repo.test.ts
- bun run test:agent-contracts | test:agent-workflows
- bun run gen:customtypes | generate-api-routes
- After build: `node dist/cjs/cli/index.js --help` and `node dist/cjs/builder/index.js` (note: global `bb` on `$PATH` may resolve `bitbadgeschaind`)

CI Run Tests: Node 22 + Bun 1.4.5, then `bun install --frozen-lockfile`, `bun test scripts/related-repo.test.ts`, `bun run test`, `bun run build`, `bun run test:agent-contracts`, and `bun run test:agent-workflows` in `packages/bitbadgesjs-sdk`.

## Architecture Notes

- Publish/import as bitbadges
- Prefer MCP bitbadges-builder emitting MsgUniversalUpdateCollection for collection flows
- Number converters: BigIntify / Numberify / Stringify
- Do not weaken tests; no secrets in commits

## Release Checklist

1. Bump `"version"` in `packages/bitbadgesjs-sdk/package.json` on `main`.
2. Push a matching `vX.Y.Z` tag (or publish a GitHub Release with that tag) to trigger `.github/workflows/publish.yml`.
3. Approve the `npm-publish` environment deployment and confirm `bitbadges@X.Y.Z` is live on npm.
4. Bump `SDK_VERSION` in `BitBadges/bitbadgeschain` `install.sh` to `X.Y.Z` so `install.bitbadges.io` installs the new SDK CLI.

## Related Repos

- BitBadges/bitbadges-monorepo (private frontend, indexer, gateway and docs)
- BitBadges/bitbadgeschain (public chain)

Public CI validates the generated OpenAPI spec without checking out private source.
The monorepo CI owns the additional website-only indexer route cross-check.
Docs generation runs in the private monorepo after its public SDK pin updates.
Keep private-parent credentials out of public workflows. Land and activate the
parent's replacement sync before retiring the old public notifier.

Local generators locate private checkouts in the monorepo or the older sibling
layout. Set `INDEXER_DIR` / `DOCS_DIR` for another location; skill generation also
accepts `DOCS_OUTPUT_DIR`. Missing checkouts fail before generation starts.
Run script tooling with Bun, including `DOCS_OUTPUT_DIR=/tmp/skills bun scripts/gen-skill-docs.ts --check` (or set `DOCS_DIR` to target `<docs>/agents/skills`).
