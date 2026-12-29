/**
 * BB-526: --url / BITBADGES_API_URL normalization across CLI commands.
 *
 * Spins up a strict local HTTP mock server that ONLY serves `/api/v0/...`
 * routes (returning 404 `{"errorMessage":"Not Found"}` for versionless paths
 * like `/collection/4` or doubled prefixes like `/api/v0/api/v0/collection/4`).
 *
 * Verifies that bare host, trailing slash, `/api/v0`, and `/api/v0/` resolve
 * identically to `/api/v0/...` for:
 *   - `bb standards inspect`
 *   - `bb balances bitbadges` (default & `--collection`)
 *   - `bb balances assets`
 *   - `bb api tokens get-collection`
 *   - `bb price`
 *   - `bb explain <collection-id>`
 *   - `bb check <collection-id> --depth review`
 */
import * as http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn } from 'node:child_process';

const cliTs = path.resolve(__dirname, '../index.ts');
const ADDR = 'bb1kjdjstflxpueykn92m2lfa9ap8wlp5rx805spc';

const SAMPLE_COLLECTION = {
  collectionId: '4',
  collectionMetadata: {
    uri: 'ipfs://QmTest',
    customData: '',
    metadata: { name: 'Test Smart Token', description: 'd', image: '' }
  },
  tokenMetadata: [],
  customData: '',
  manager: ADDR,
  standards: ['Smart Token'],
  isArchived: false,
  tokensUsed: [{ start: '1', end: '1' }],
  defaultBalances: {
    balances: [],
    incomingApprovals: [],
    outgoingApprovals: [],
    autoApproveSelfInitiatedOutgoingTransfers: true,
    autoApproveSelfInitiatedIncomingTransfers: true,
    autoApproveAllIncomingTransfers: false,
    userPermissions: {
      canUpdateOutgoingApprovals: [],
      canUpdateIncomingApprovals: [],
      canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
      canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
      canUpdateAutoApproveAllIncomingTransfers: []
    },
    _docId: '4:',
    collectionId: '4',
    cosmosAddress: '',
    bitbadgesAddress: '',
    updateHistory: []
  },
  collectionApprovals: [],
  collectionPermissions: {
    canDeleteCollection: [],
    canArchiveCollection: [],
    canUpdateStandards: [],
    canUpdateCustomData: [],
    canUpdateManager: [],
    canUpdateCollectionMetadata: [],
    canUpdateValidTokenIds: [],
    canUpdateTokenMetadata: [],
    canUpdateCollectionApprovals: [],
    canAddMoreAliasPaths: [],
    canAddMoreCosmosCoinWrapperPaths: [],
    canUpdateOffChainBalancesMetadata: []
  },
  managerTimeline: [{ manager: ADDR, timelineTimes: [{ start: '1', end: '18446744073709551615' }] }],
  collectionMetadataTimeline: [{ collectionMetadata: { uri: 'ipfs://QmTest', customData: '' }, timelineTimes: [{ start: '1', end: '18446744073709551615' }] }],
  tokenMetadataTimeline: [],
  customDataTimeline: [],
  standardsTimeline: [{ standards: ['Smart Token'], timelineTimes: [{ start: '1', end: '18446744073709551615' }] }],
  isArchivedTimeline: [],
  aliasPaths: [],
  cosmosCoinWrapperPaths: [],
  invariants: {
    noCustomOwnershipTimes: false,
    maxSupplyPerId: '0',
    noForcefulPostMintTransfers: false,
    disablePoolCreation: false,
    cosmosCoinBackedPath: null,
    evmQueryChallenges: []
  },
  createdBy: ADDR,
  createdBlock: 66,
  createdTimestamp: 1729653991979,
  updateHistory: [],
  validTokenIds: [{ start: '1', end: '1' }],
  mintEscrowAddress: 'bb19gy5mk8p0k7tuvwmlsz2df46j6fltk3urd2slkmfczn202yl7urqkjf96s',
  owners: [],
  activity: [],
  approvalTrackers: [],
  challengeTrackers: [],
  listings: [],
  claims: [],
  tokenFloorPrices: [],
  views: {},
  standardsConformance: {}
};

async function runCli(
  args: string[],
  extraEnv: Record<string, string> = {}
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-urlnorm-'));
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn('bun', [cliTs, ...args], {
        env: {
          PATH: process.env.PATH,
          HOME: home,
          BITBADGES_CONFIG_DIR: home,
          BB_QUIET: '1',
          ...extraEnv
        }
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (c) => (stdout += String(c)));
      child.stderr.on('data', (c) => (stderr += String(c)));
      child.on('error', reject);
      child.on('close', (code) => resolve({ status: code, stdout, stderr }));
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

describe('CLI --url and BITBADGES_API_URL normalization (BB-526)', () => {
  let server: http.Server;
  let origin: string;
  let seenPathsByKey = new Map<string, string[]>();
  let keyCounter = 0;
  const nextKey = () => `test-key-${++keyCounter}`;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const reqPath = (req.url || '').split('?')[0];
      const apiKey = String(req.headers['x-api-key'] || 'default');
      let list = seenPathsByKey.get(apiKey);
      if (!list) {
        list = [];
        seenPathsByKey.set(apiKey, list);
      }
      list.push(reqPath);
      req.resume();
      res.setHeader('Content-Type', 'application/json');

      if (req.method === 'GET' && reqPath === '/api/v0/collection/4') {
        res.statusCode = 200;
        res.end(JSON.stringify({ collection: SAMPLE_COLLECTION }));
        return;
      }
      if (req.method === 'GET' && reqPath === `/api/v0/account/${ADDR}/balances`) {
        res.statusCode = 200;
        res.end(JSON.stringify({ balances: [], pagination: { hasMore: false } }));
        return;
      }
      if (req.method === 'GET' && reqPath === `/api/v0/collection/4/balance/${ADDR}`) {
        res.statusCode = 200;
        res.end(JSON.stringify({ balance: { balances: [] } }));
        return;
      }
      if (req.method === 'POST' && reqPath === '/api/v0/swap/balances') {
        res.statusCode = 200;
        res.end(JSON.stringify({ chains: { 'bitbadges-1': { [ADDR]: { denoms: {} } } } }));
        return;
      }
      if (req.method === 'POST' && reqPath === '/api/v0/assetPairs/byDenoms') {
        res.statusCode = 200;
        res.end(JSON.stringify({ assetPairs: [{ asset: 'ubadge', symbol: 'BADGE', price: 0.01 }] }));
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ errorMessage: 'Not Found' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    origin = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    seenPathsByKey = new Map();
  });

  const urlVariants = () => [
    ['bare host', origin],
    ['bare host with trailing slash', `${origin}/`],
    ['with /api/v0', `${origin}/api/v0`],
    ['with /api/v0/', `${origin}/api/v0/`]
  ] as const;

  it('bb standards inspect resolves /api/v0/collection/4 across all 4 --url shapes', async () => {
    await Promise.all(
      urlVariants().map(async ([, url]) => {
        const key = nextKey();
        const res = await runCli([
          'standards', 'inspect', '4', '--family', 'smart-token',
          '--url', url, '--api-key', key, '--condensed'
        ]);
        expect(res.status).toBe(0);
        const env = JSON.parse(res.stdout.trim());
        expect(env.ok).toBe(true);
        expect(env.data.collectionId).toBe('4');
        expect(seenPathsByKey.get(key)).toEqual(['/api/v0/collection/4']);
      })
    );
  }, 30_000);

  it('bb balances bitbadges resolves /api/v0/account/:addr/balances and /api/v0/collection/:id/balance/:addr across all 4 --url shapes', async () => {
    await Promise.all(
      urlVariants().flatMap(([, url]) => [
        (async () => {
          const key = nextKey();
          const res = await runCli([
            'balances', 'bitbadges', ADDR,
            '--url', url, '--api-key', key, '--condensed'
          ]);
          expect(res.status).toBe(0);
          expect(JSON.parse(res.stdout.trim()).ok).toBe(true);
          expect(seenPathsByKey.get(key)).toEqual([`/api/v0/account/${ADDR}/balances`]);
        })(),
        (async () => {
          const key = nextKey();
          const colRes = await runCli([
            'balances', 'bitbadges', ADDR, '--collection', '4',
            '--url', url, '--api-key', key, '--condensed'
          ]);
          expect(colRes.status).toBe(0);
          expect(JSON.parse(colRes.stdout.trim()).ok).toBe(true);
          expect(seenPathsByKey.get(key)).toEqual([`/api/v0/collection/4/balance/${ADDR}`]);
        })()
      ])
    );
  }, 30_000);

  it('bb balances assets resolves /api/v0/swap/balances across all 4 --url shapes', async () => {
    await Promise.all(
      urlVariants().map(async ([, url]) => {
        const key = nextKey();
        const res = await runCli([
          'balances', 'assets', ADDR,
          '--url', url, '--api-key', key, '--condensed'
        ]);
        expect(res.status).toBe(0);
        expect(JSON.parse(res.stdout.trim()).ok).toBe(true);
        expect(seenPathsByKey.get(key)).toEqual(['/api/v0/swap/balances']);
      })
    );
  }, 30_000);

  it('bb api tokens get-collection and bb price normalize all 4 --url shapes', async () => {
    await Promise.all(
      urlVariants().flatMap(([, url]) => [
        (async () => {
          const key = nextKey();
          const apiRes = await runCli([
            'api', 'tokens', 'get-collection', '4',
            '--url', url, '--api-key', key, '--condensed'
          ]);
          expect(apiRes.status).toBe(0);
          expect(JSON.parse(apiRes.stdout.trim()).ok).toBe(true);
          expect(seenPathsByKey.get(key)).toEqual(['/api/v0/collection/4']);
        })(),
        (async () => {
          const key = nextKey();
          const priceRes = await runCli([
            'price', 'ubadge',
            '--url', url, '--api-key', key, '--condensed'
          ]);
          expect(priceRes.status).toBe(0);
          expect(JSON.parse(priceRes.stdout.trim()).ok).toBe(true);
          expect(seenPathsByKey.get(key)).toEqual(['/api/v0/assetPairs/byDenoms']);
        })()
      ])
    );
  }, 30_000);

  it('bb explain and bb check normalize all 4 --url shapes without double-appending /api/v0', async () => {
    await Promise.all(
      urlVariants().flatMap(([, url]) => [
        (async () => {
          const key = nextKey();
          const explainRes = await runCli([
            'explain', '4',
            '--url', url, '--api-key', key, '--condensed'
          ]);
          expect(explainRes.status).toBe(0);
          expect(JSON.parse(explainRes.stdout.trim()).ok).toBe(true);
          expect(seenPathsByKey.get(key)).toEqual(['/api/v0/collection/4']);
        })(),
        (async () => {
          const key = nextKey();
          const checkRes = await runCli([
            'check', '4', '--depth', 'review',
            '--url', url, '--api-key', key, '--condensed'
          ]);
          const checkEnv = JSON.parse(checkRes.stdout.trim());
          expect(checkEnv.error?.code).not.toBe('fetch_failed');
          expect(seenPathsByKey.get(key)).toEqual(['/api/v0/collection/4']);
        })()
      ])
    );
  }, 30_000);

  it('BITBADGES_API_URL env var works with bare host and /api/v0/ across standards, balances, and explain', async () => {
    await Promise.all(
      urlVariants().flatMap(([, url]) => [
        (async () => {
          const key = nextKey();
          const sRes = await runCli(
            ['standards', 'inspect', '4', '--family', 'smart-token', '--api-key', key, '--condensed'],
            { BITBADGES_API_URL: url }
          );
          expect(sRes.status).toBe(0);
          expect(seenPathsByKey.get(key)).toEqual(['/api/v0/collection/4']);
        })(),
        (async () => {
          const key = nextKey();
          const bRes = await runCli(
            ['balances', 'bitbadges', ADDR, '--api-key', key, '--condensed'],
            { BITBADGES_API_URL: url }
          );
          expect(bRes.status).toBe(0);
          expect(seenPathsByKey.get(key)).toEqual([`/api/v0/account/${ADDR}/balances`]);
        })(),
        (async () => {
          const key = nextKey();
          const eRes = await runCli(
            ['explain', '4', '--api-key', key, '--condensed'],
            { BITBADGES_API_URL: url }
          );
          expect(eRes.status).toBe(0);
          expect(seenPathsByKey.get(key)).toEqual(['/api/v0/collection/4']);
        })()
      ])
    );
  }, 30_000);
});
