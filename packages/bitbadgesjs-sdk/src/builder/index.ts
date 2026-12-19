#!/usr/bin/env node

/**
 * BitBadges Builder — Model Context Protocol (MCP) stdio server bin.
 *
 * Entry point when users run `bitbadges-builder` or point Claude Desktop at
 * this package as an MCP server. The actual tool/resource handlers live in
 * `./tools/registry.ts` and `./resources/registry.ts` — this file is just
 * the stdio transport + lifecycle wrapper. For in-process use, import the
 * registry directly or call `bitbadges-cli <verb>` (build/check/tool/...).
 *
 * Example natural-language usage (via an MCP client):
 * > "Create a 1:1 backed USDC stablecoin with 100 USDC/day spend limit"
 *
 * Supported collection types:
 * - Smart Tokens (IBC-backed stablecoins, wrapped assets)
 * - Fungible Tokens (ERC-20 style)
 * - NFT Collections
 * - Subscriptions
 */

import { realpathSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer, getBuilderPackageVersion } from './server.js';
import { MCP_TOOLSET_NAMES } from './tools/registry.js';

export const DEFAULT_BUILDER_TOOLSETS = 'core';

const VALID_BUILDER_TOOLSET_VALUES: readonly string[] = [...MCP_TOOLSET_NAMES, 'all', '*'];
const VALID_BUILDER_TOOLSET_SET = new Set<string>(VALID_BUILDER_TOOLSET_VALUES);

function parseToolsetTokens(raw?: string): string[] {
  if (raw === undefined) return [];
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Validate a comma-separated toolsets value against the known toolset names plus `"all"` and `"*"`.
 */
export function validateBuilderToolsets(
  raw: string
): { valid: true; normalized: string } | { valid: false; invalid: string[] } {
  const tokens = parseToolsetTokens(raw);
  const invalid = tokens.filter((t) => !VALID_BUILDER_TOOLSET_SET.has(t));
  if (tokens.length === 0 || invalid.length > 0) {
    return { valid: false, invalid };
  }
  return { valid: true, normalized: tokens.join(',') };
}

export function formatBuilderHelp(version: string = getBuilderPackageVersion()): string {
  return [
    `bitbadges-builder v${version} — BitBadges Builder MCP stdio server`,
    '',
    'Usage:',
    '  bitbadges-builder                    Start the MCP server over stdio (default toolset: core)',
    '  bitbadges-builder --toolsets <list>  Start with specific toolsets (e.g. core, query,validate, or all)',
    '  bitbadges-builder --version          Print package version and exit',
    '  bitbadges-builder --help             Show this help message and exit',
    '',
    'Options:',
    `  --toolsets <list>            Comma-separated toolsets for tools/list (default: ${DEFAULT_BUILDER_TOOLSETS}; use "all" or "*" for all tools)`,
    '  -v, --version                Print package version and exit',
    '  -h, --help                   Show this help message and exit',
    '',
    'Environment Variables:',
    `  BITBADGES_MCP_TOOLSETS       Comma-separated toolset filter for tools/list when --toolsets is omitted`,
    `                               (default: ${DEFAULT_BUILDER_TOOLSETS}; set to "all" or "*" to expose all tools).`,
    `                               Available toolsets: ${MCP_TOOLSET_NAMES.join(', ')}`,
    '  BITBADGES_API_KEY            API key for query / simulation tools',
    '  BITBADGES_API_URL            Optional custom indexer API base URL',
    ''
  ].join('\n');
}

export interface BuilderCliArgsResult {
  exit: boolean;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  toolsets?: string;
}

export function handleBuilderCliArgs(args: readonly string[], entryFile?: string): BuilderCliArgsResult {
  if (args.includes('--version') || args.includes('-v')) {
    return { exit: true, stdout: getBuilderPackageVersion(entryFile) + '\n' };
  }
  if (args.includes('--help') || args.includes('-h')) {
    return { exit: true, stdout: formatBuilderHelp(getBuilderPackageVersion(entryFile)) };
  }

  let toolsets: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    let rawVal: string;
    if (arg === '--toolsets') {
      const next = args[i + 1];
      if (next === undefined || next.trim().length === 0 || next.startsWith('-')) {
        return {
          exit: true,
          exitCode: 1,
          stderr: 'Missing value for --toolsets. Pass a comma-separated list such as --toolsets core or --toolsets all.\n'
        };
      }
      rawVal = next.trim();
      i++;
    } else if (arg.startsWith('--toolsets=')) {
      rawVal = arg.slice('--toolsets='.length).trim();
      if (rawVal.length === 0) {
        return {
          exit: true,
          exitCode: 1,
          stderr: 'Missing value for --toolsets. Pass a comma-separated list such as --toolsets=core or --toolsets=all.\n'
        };
      }
    } else {
      return {
        exit: true,
        exitCode: 1,
        stderr: `Unknown argument: ${arg}. Run bitbadges-builder --help for usage.\n`
      };
    }

    const checked = validateBuilderToolsets(rawVal);
    if (!checked.valid) {
      return {
        exit: true,
        exitCode: 1,
        stderr: `Invalid --toolsets value "${rawVal}". Valid values: ${VALID_BUILDER_TOOLSET_VALUES.join(', ')}.\n`
      };
    }
    toolsets = checked.normalized;
  }

  return toolsets !== undefined ? { exit: false, toolsets } : { exit: false };
}

/**
 * Resolve effective toolsets for the `bitbadges-builder` stdio MCP server binary.
 * Precedence: CLI `--toolsets` > `BITBADGES_MCP_TOOLSETS` env var > `'core'` default.
 * Empty or comma/whitespace-only values fall back to `'core'` instead of exposing all tools.
 */
export function resolveBuilderToolsets(
  cliToolsets?: string,
  envToolsets: string | undefined = process.env.BITBADGES_MCP_TOOLSETS
): string {
  const cliTokens = parseToolsetTokens(cliToolsets);
  if (cliTokens.length > 0) {
    return cliTokens.join(',');
  }
  const envTokens = parseToolsetTokens(envToolsets);
  if (envTokens.length > 0) {
    return envTokens.join(',');
  }
  return DEFAULT_BUILDER_TOOLSETS;
}

async function main() {
  const handled = handleBuilderCliArgs(process.argv.slice(2), process.argv[1]);
  if (handled.exit) {
    if (handled.stdout) process.stdout.write(handled.stdout);
    if (handled.stderr) process.stderr.write(handled.stderr);
    process.exit(handled.exitCode ?? 0);
  }

  const toolsets = resolveBuilderToolsets(handled.toolsets);
  const checked = validateBuilderToolsets(toolsets);
  if (!checked.valid) {
    process.stderr.write(
      `Invalid BITBADGES_MCP_TOOLSETS value "${process.env.BITBADGES_MCP_TOOLSETS ?? toolsets}". Valid values: ${VALID_BUILDER_TOOLSET_VALUES.join(', ')}.\n`
    );
    process.exit(1);
  }

  const server = createServer({ toolsets: checked.normalized });
  const transport = new StdioServerTransport();

  await server.connect(transport);

  // Handle graceful shutdown
  process.on('SIGINT', async () => {
    await server.close();
    process.exit(0);
  });

  process.on('SIGTERM', async () => {
    await server.close();
    process.exit(0);
  });
}

// Only start the stdio server when executed directly as the bin entry point
// (not when imported in unit tests or library code).
const isDirectExecution = (() => {
  if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
    return true;
  }
  if (typeof process === 'undefined' || !Array.isArray(process.argv) || typeof process.argv[1] !== 'string') {
    return false;
  }
  let resolved = process.argv[1];
  try {
    resolved = realpathSync(resolved);
  } catch {
    // Keep original argv[1] if realpath fails.
  }
  return /(?:^|[\\/])builder[\\/]index\.(?:[cm]?js|ts)$|(?:^|[\\/])bitbadges-builder$/.test(resolved);
})();

if (isDirectExecution) {
  main().catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}
