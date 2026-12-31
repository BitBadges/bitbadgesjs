/**
 * Command-tree shape tests for doctor.ts.
 *
 * doctor's probes hit the local filesystem, indexer, and MCP bin — full
 * coverage runs in the integration suite. This spec just locks the flag
 * surface so the contract documented in cli-discovery.spec.ts (--json,
 * --with-preview, network selection) stays stable across refactors.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { doctorCommand } from './doctor.js';

describe('doctorCommand shape', () => {
  it('is a flat command (no subcommands)', () => {
    expect(doctorCommand.commands.length).toBe(0);
  });

  it('exposes envelope output flags + --with-preview + network selectors', () => {
    const longs = (doctorCommand.options as any[]).map((o) => o.long);
    expect(longs).toEqual(
      expect.arrayContaining([
        '--condensed',
        '--output-file',
        '--with-preview',
        '--network',
        '--mainnet',
        '--testnet',
        '--local',
        '--url',
      ]),
    );
  });
});

describe('doctor config file path', () => {
  const originalDir = process.env.BITBADGES_CONFIG_DIR;
  afterEach(() => {
    if (originalDir === undefined) delete process.env.BITBADGES_CONFIG_DIR;
    else process.env.BITBADGES_CONFIG_DIR = originalDir;
  });

  it('resolves the config path from BITBADGES_CONFIG_DIR, like every config read', async () => {
    process.env.BITBADGES_CONFIG_DIR = '/tmp/bb-isolated-agent';
    const { configPath } = await import('../utils/config.js');
    expect(configPath()).toBe('/tmp/bb-isolated-agent/config.json');
  });
});

describe('doctor API key network reporting (BB-580)', () => {
  const cliTs = path.resolve(__dirname, '../index.ts');

  function runDoctor(args: string[], configObj?: Record<string, unknown>, envExtra: Record<string, string> = {}) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-doctor-test-'));
    try {
      if (configObj) {
        fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(configObj) + '\n');
      }
      return spawnSync('bun', [cliTs, 'doctor', ...args], {
        encoding: 'utf-8',
        timeout: 15_000,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          BITBADGES_CONFIG_DIR: home,
          BB_QUIET: '1',
          ...envExtra
        }
      });
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }

  it('reports API key (testnet) when config.network is testnet even with mainnet BITBADGES_API_KEY set', () => {
    const res = runDoctor([], { network: 'testnet', apiKey: 'mainnet-cfg' }, { BITBADGES_API_KEY: 'mainnet-env' });
    expect(res.status).toBe(0);
    const env = JSON.parse(res.stdout);
    const apiCheck = env.data.find((c: any) => c.name.startsWith('API key'));
    expect(apiCheck).toEqual({
      name: 'API key (testnet)',
      status: 'skip',
      detail: 'no key set (BITBADGES_API_KEY_TESTNET or config.apiKeyTestnet; optional for keyless public reads)'
    });
  });

  it('reports API key (testnet) when --url targets https://api-testnet.bitbadges.io', () => {
    const res = runDoctor(
      ['--url', 'https://api-testnet.bitbadges.io'],
      { apiKey: 'mainnet-cfg' },
      { BITBADGES_API_KEY: 'mainnet-env' }
    );
    expect(res.status).toBe(0);
    const env = JSON.parse(res.stdout);
    const apiCheck = env.data.find((c: any) => c.name.startsWith('API key'));
    expect(apiCheck).toEqual({
      name: 'API key (testnet)',
      status: 'skip',
      detail: 'no key set (BITBADGES_API_KEY_TESTNET or config.apiKeyTestnet; optional for keyless public reads)'
    });
  });
});
