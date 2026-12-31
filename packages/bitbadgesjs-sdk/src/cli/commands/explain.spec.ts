import * as http from 'node:http';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const cliTs = path.resolve(__dirname, '../index.ts');

function runExplain(args: string[], env: Record<string, string> = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-explain-test-'));
  try {
    return spawnSync('bun', [cliTs, 'explain', ...args], {
      encoding: 'utf-8',
      timeout: 15_000,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        BITBADGES_CONFIG_DIR: home,
        BB_QUIET: '1',
        ...env
      }
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

async function runExplainAsync(
  args: string[],
  env: Record<string, string> = {}
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-explain-async-'));
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn('bun', [cliTs, 'explain', ...args], {
        env: {
          PATH: process.env.PATH,
          HOME: home,
          BITBADGES_CONFIG_DIR: home,
          BB_QUIET: '1',
          ...env
        }
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.on('error', reject);
      child.on('close', (code) => resolve({ status: code, stdout, stderr }));
    });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

describe('bb explain error envelopes (BB-296)', () => {
  it('emits missing_api_key JSON envelope on stdout when querying mainnet numeric id without a key', () => {
    const res = runExplain(['1']);
    expect(res.status).toBe(2);
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.error.code).toBe('missing_api_key');
    expect(env.error.message).toMatch(/API key/i);
    expect(env.error.message).not.toMatch(/--network local/i);
  });

  it('emits missing_api_key JSON envelope on HTTP 401 without blaming --network local', async () => {
    const server = http.createServer((_req, res) => {
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ errorMessage: 'Unauthorized' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await runExplainAsync(['1', '--url', `http://127.0.0.1:${port}`, '--api-key', 'bad-key']);
      expect(res.status).toBe(2);
      const env = JSON.parse(res.stdout);
      expect(env.ok).toBe(false);
      expect(env.error.code).toBe('missing_api_key');
      expect(env.error.message).toMatch(/401/);
      expect(env.error.message).toMatch(/API key/i);
      expect(env.error.message).not.toMatch(/--network local/i);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('emits invalid_input JSON envelope on malformed JSON with a single Accepts hint', () => {
    const res = runExplain(['{broken']);
    expect(res.status).toBe(2);
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(false);
    expect(env.error.code).toBe('invalid_input');
    expect((env.error.message.match(/Accepts:/g) ?? []).length).toBe(1);
    expect(env.error.message).not.toContain('..');
  });
});

describe('bb explain unwraps the indexer { collection } wrapper (BB-422)', () => {
  // Shape of a real mainnet GET /collection/{id} doc with arrays emptied.
  const doc = {
    "collectionId": "7",
    "collectionMetadata": {
      "uri": "ipfs://example",
      "customData": "",
      "metadata": {
        "name": "Example",
        "description": "d",
        "image": ""
      }
    },
    "tokenMetadata": [],
    "customData": "",
    "manager": "bb1kj9kt5y64n5a8677fhjqnmcc24ht2vy9atmdls",
    "collectionPermissions": {
      "canDeleteCollection": [],
      "canArchiveCollection": [],
      "canUpdateStandards": [],
      "canUpdateCustomData": [],
      "canUpdateManager": [],
      "canUpdateCollectionMetadata": [],
      "canUpdateValidTokenIds": [],
      "canUpdateTokenMetadata": [],
      "canUpdateCollectionApprovals": [],
      "canAddMoreAliasPaths": [],
      "canAddMoreCosmosCoinWrapperPaths": [],
      "canUpdateOffChainBalancesMetadata": []
    },
    "collectionApprovals": [],
    "standards": [],
    "isArchived": false,
    "defaultBalances": {
      "balances": [],
      "incomingApprovals": [],
      "outgoingApprovals": [],
      "userPermissions": {
        "canUpdateOutgoingApprovals": [],
        "canUpdateIncomingApprovals": [],
        "canUpdateAutoApproveSelfInitiatedOutgoingTransfers": [],
        "canUpdateAutoApproveSelfInitiatedIncomingTransfers": [],
        "canUpdateAutoApproveAllIncomingTransfers": []
      },
      "autoApproveSelfInitiatedOutgoingTransfers": true,
      "autoApproveSelfInitiatedIncomingTransfers": true,
      "autoApproveAllIncomingTransfers": false,
      "_docId": "1:",
      "collectionId": "1",
      "cosmosAddress": "",
      "bitbadgesAddress": "",
      "updateHistory": []
    },
    "createdBy": "bb1697paq445hk3f4wa3m3nqajpscewd2salnldr4",
    "createdBlock": 66,
    "createdTimestamp": 1729653991979,
    "updateHistory": [],
    "validTokenIds": [
      {
        "start": "1",
        "end": "1"
      }
    ],
    "mintEscrowAddress": "bb19gy5mk8p0k7tuvwmlsz2df46j6fltk3urd2slkmfczn202yl7urqkjf96s",
    "cosmosCoinWrapperPaths": [],
    "aliasPaths": [],
    "invariants": {
      "noCustomOwnershipTimes": false,
      "maxSupplyPerId": 0,
      "cosmosCoinBackedPath": null,
      "noForcefulPostMintTransfers": false,
      "disablePoolCreation": false,
      "evmQueryChallenges": []
    },
    "owners": [],
    "activity": [],
    "approvalTrackers": [],
    "challengeTrackers": [],
    "listings": [],
    "claims": [],
    "tokenFloorPrices": [],
    "collectionMetadataTimeline": [],
    "tokenMetadataTimeline": [],
    "customDataTimeline": [],
    "managerTimeline": [],
    "standardsTimeline": [],
    "isArchivedTimeline": [],
    "views": {},
    "stats": {
      "_id": "6b86b273ff34fce19d6b804e",
      "_docId": "1",
      "collectionId": "7",
      "overallVolume": [],
      "dailyVolume": [],
      "weeklyVolume": [],
      "monthlyVolume": [],
      "yearlyVolume": [],
      "lastUpdatedAt": 1795910412039,
      "floorPrices": [],
      "uniqueOwners": [],
      "payoutRewards": [],
      "__v": 0,
      "lastUpdated": 1795910412039,
      "numUniqueOwners": 0,
      "floorPriceHistory": []
    },
    "standardsConformance": {}
  };

  it('explains a numeric id when the API answers { collection: {...} }', async () => {
    const server = http.createServer((req, res) => {
      res.statusCode = req.url === '/api/v0/collection/7' ? 200 : 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(req.url === '/api/v0/collection/7' ? { collection: doc } : { errorMessage: 'nf' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const res = await runExplainAsync(['7', '--url', `http://127.0.0.1:${port}`, '--api-key', 'k']);
      const env = JSON.parse(res.stdout);
      expect(env.error).toBeNull();
      expect(env.ok).toBe(true);
      expect(env.data.kind).toBe('collection');
      expect(res.status).toBe(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('explains a piped `bb api tokens get-collection` envelope', () => {
    const res = runExplain([JSON.stringify({ ok: true, data: { collection: doc }, warnings: [], error: null })]);
    const env = JSON.parse(res.stdout);
    expect(env.ok).toBe(true);
    expect(env.data.kind).toBe('collection');
  });

  it('allows keyless explain via BITBADGES_API_URL or config.url without leaking mainnet BITBADGES_API_KEY', async () => {
    const seenHeaders: http.IncomingHttpHeaders[] = [];
    const server = http.createServer((req, res) => {
      seenHeaders.push(req.headers);
      res.statusCode = req.url === '/api/v0/collection/7' ? 200 : 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(req.url === '/api/v0/collection/7' ? { collection: doc } : { errorMessage: 'nf' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-explain-cfg-'));
    try {
      // 1. BITBADGES_API_URL pointing to local indexer, no CLI flags, mainnet key set
      const viaEnv = await runExplainAsync(['7'], {
        BITBADGES_API_URL: `http://127.0.0.1:${port}`,
        BITBADGES_API_KEY: 'mainnet-secret'
      });
      expect(viaEnv.status).toBe(0);
      expect(JSON.parse(viaEnv.stdout).ok).toBe(true);

      // 2. config.url pointing to local indexer, no CLI flags, mainnet key set
      fs.writeFileSync(
        path.join(home, 'config.json'),
        JSON.stringify({ url: `http://127.0.0.1:${port}`, apiKey: 'mainnet-cfg' }) + '\n'
      );
      const viaCfg = await new Promise<{ status: number | null; stdout: string }>((resolve, reject) => {
        const child = spawn('bun', [cliTs, 'explain', '7'], {
          env: {
            PATH: process.env.PATH,
            HOME: home,
            BITBADGES_CONFIG_DIR: home,
            BITBADGES_API_KEY: 'mainnet-secret',
            BB_QUIET: '1'
          }
        });
        let stdout = '';
        child.stdout.on('data', (c) => (stdout += String(c)));
        child.on('error', reject);
        child.on('close', (code) => resolve({ status: code, stdout }));
      });
      expect(viaCfg.status).toBe(0);
      expect(JSON.parse(viaCfg.stdout).ok).toBe(true);

      expect(seenHeaders).toHaveLength(2);
      expect('x-api-key' in seenHeaders[0]).toBe(false);
      expect('x-api-key' in seenHeaders[1]).toBe(false);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 30_000);
});
