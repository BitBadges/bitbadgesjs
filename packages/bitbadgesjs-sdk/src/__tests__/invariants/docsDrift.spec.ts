import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  BitBadgesKeplrSuggestTestnetChainInfo,
  EVMChainIDTestnet,
  TESTNET_CHAIN_DETAILS
} from '../../common/constants.js';
import { assertNetworkAvailable, NETWORK_CONFIGS } from '../../signing/types.js';

const PACKAGE_ROOT = path.resolve(__dirname, '../../..');
const SRC_ROOT = path.join(PACKAGE_ROOT, 'src');
const THIS_FILE = path.resolve(__filename);

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts') && full !== THIS_FILE) {
      out.push(full);
    }
  }
  return out;
}

describe('SDK zero-drift invariants (testnet config, live doc URLs, brand policy)', () => {
  const allSrcFiles = walkTsFiles(SRC_ROOT);
  const nonTestSrcFiles = allSrcFiles.filter((f) => !f.endsWith('.spec.ts') && !f.endsWith('.test.ts'));
  const docFiles = [
    path.join(PACKAGE_ROOT, 'README.md'),
    path.join(PACKAGE_ROOT, 'AI_AGENT_GUIDE.md')
  ];

  it('exposes the live bitbadges-testnet-1 configuration and keeps testnet enabled', () => {
    expect(TESTNET_CHAIN_DETAILS.cosmosChainId).toBe('bitbadges-testnet-1');
    expect(EVMChainIDTestnet).toBe('50025');
    expect(BitBadgesKeplrSuggestTestnetChainInfo.chainId).toBe('bitbadges-testnet-1');
    expect(BitBadgesKeplrSuggestTestnetChainInfo.rpc).toBe('https://rpc-testnet.bitbadges.io');
    expect(BitBadgesKeplrSuggestTestnetChainInfo.rest).toBe('https://lcd-testnet.bitbadges.io');

    expect(NETWORK_CONFIGS.testnet).toEqual({
      apiUrl: 'https://api-testnet.bitbadges.io',
      nodeUrl: 'https://lcd-testnet.bitbadges.io',
      cosmosChainId: 'bitbadges-testnet-1',
      evmChainId: 50025,
      evmRpcUrl: 'https://evm-rpc-testnet.bitbadges.io'
    });
    expect(NETWORK_CONFIGS.testnet.disabled).not.toBe(true);
    expect(() => assertNetworkAvailable('testnet')).not.toThrow();
  });

  it('contains no retired bitbadges-2 chain ID references in src/', () => {
    const retiredChainId = ['bitbadges', '2'].join('-');
    const hits: string[] = [];
    for (const file of allSrcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes(retiredChainId)) {
        hits.push(path.relative(PACKAGE_ROOT, file));
      }
    }
    expect(hits).toEqual([]);
  });

  it('contains no legacy /for-developers/ doc URLs in src/ or package markdown docs', () => {
    const legacyPrefix = ['docs.bitbadges.io', 'for-developers'].join('/');
    const hits: string[] = [];
    for (const file of [...allSrcFiles, ...docFiles]) {
      const content = fs.readFileSync(file, 'utf8');
      if (content.includes(legacyPrefix)) {
        hits.push(path.relative(PACKAGE_ROOT, file));
      }
    }
    expect(hits).toEqual([]);
  });

  it('contains no stale api.bitbadges.io/testnet URLs or stale JSDoc routes/subpaths in non-test src/', () => {
    const stalePatterns = [
      ['api.bitbadges.io', 'testnet'].join('/'),
      ['bitbadgesjs-sdk', 'gamm'].join('/'),
      'dynamicStore/:dynamicStoreId/:key'
    ];
    const hits: string[] = [];
    for (const file of nonTestSrcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      for (const pattern of stalePatterns) {
        if (content.includes(pattern)) {
          hits.push(`${path.relative(PACKAGE_ROOT, file)} -> ${pattern}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('enforces brand-policy wording across src/, README.md, AI_AGENT_GUIDE.md, and package.json', () => {
    const bannedPhrases = [/\bmulti-chain\b/i, /\bdigital identity\b/i, /\bon-chain badges\b/i];
    const hits: string[] = [];
    for (const file of [...allSrcFiles, ...docFiles, path.join(PACKAGE_ROOT, 'package.json')]) {
      const content = fs.readFileSync(file, 'utf8');
      for (const re of bannedPhrases) {
        if (re.test(content)) {
          hits.push(`${path.relative(PACKAGE_ROOT, file)} -> ${re.source}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });
});
