/**
 * Local Mock-HTTP Contract Integration Suite for `BitBadgesAPI` and `node-rest-api`.
 *
 * Spins up a real ephemeral `http.createServer` on `127.0.0.1:0` and verifies:
 *   - Exact HTTP method, path, query params, request body, and headers (`x-api-key`, `Authorization`)
 *   - `BigInt` hydration for values > 2^53 (post-v34 account numbers, nanosecond nonces, uint64 max)
 *   - Pagination `bookmark` / `hasMore` round-trips
 *   - HTTP 400 / 401 / 402 / 404 / 429 (`Retry-After`) / 500 error propagation
 *   - All `node-rest-api` endpoints (`account`, `balances`, `broadcast`, `gov`, `ibc`, `staking`)
 */

import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import axios from 'axios';
import { BitBadgesAPI } from '@/api-indexer/BitBadgesApi.js';
import { BigIntify } from '@/common/string-numbers.js';
import {
  BroadcastMode,
  generateEndpointAccount,
  generateEndpointBalances,
  generateEndpointBroadcast,
  generateEndpointDistributionRewardsByAddress,
  generateEndpointGetDelegations,
  generateEndpointGetUndelegations,
  generateEndpointGetValidators,
  generateEndpointIBCChannels,
  generateEndpointProposals,
  generateEndpointProposalTally,
  generatePostBodyBroadcast,
  ProposalStatus
} from '@/node-rest-api/index.js';
import { TxRaw } from '@/proto/cosmos/tx/v1beta1/tx_pb.js';

interface RecordedRequest {
  method: string;
  pathname: string;
  query: Record<string, string>;
  headers: http.IncomingHttpHeaders;
  bodyText: string;
  bodyJson?: any;
}

const TEST_API_KEY = 'bb-contract-test-secret-key-999';
const TEST_BEARER = 'bb-contract-bearer-token-777';
const TEST_ADDR = 'bb1xvenxvenxvenxvenxvenxvenxvenxvenlrd2nm';
const TEST_ETH = '0x3333333333333333333333333333333333333333';
const HUGE_ACCOUNT_NUM = '11715262360359940575';
const HUGE_SEQUENCE = '1756500000000000123';
const MAX_UINT64_STR = '18446744073709551615';
const HUGE_BALANCE_AMT = '9007199254740999'; // > 2^53

describe('BitBadgesAPI & node-rest-api Mock-HTTP Contract Suite', () => {
  let server: http.Server;
  let baseUrl: string;
  let requests: RecordedRequest[];
  let nextErrorOverride: { status: number; body: any; headers?: Record<string, string> } | null;

  beforeAll(async () => {
    requests = [];
    nextErrorOverride = null;

    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const bodyText = Buffer.concat(chunks).toString('utf8');
        let bodyJson: any;
        if (bodyText) {
          try {
            bodyJson = JSON.parse(bodyText);
          } catch {
            // Non-JSON payload
          }
        }
        const parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
        const query: Record<string, string> = {};
        parsed.searchParams.forEach((v, k) => {
          query[k] = v;
        });

        requests.push({
          method: (req.method ?? 'GET').toUpperCase(),
          pathname: parsed.pathname,
          query,
          headers: req.headers,
          bodyText,
          bodyJson
        });

        const sendJson = (status: number, payload: unknown, extraHeaders: Record<string, string> = {}) => {
          res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close', ...extraHeaders });
          res.end(JSON.stringify(payload));
        };

        if (nextErrorOverride) {
          const err = nextErrorOverride;
          nextErrorOverride = null;
          return sendJson(err.status, err.body, err.headers);
        }

        const makeMockCollection = (standards: string[]) => ({
          _docId: '42',
          collectionId: '42',
          createdBy: TEST_ADDR,
          manager: TEST_ADDR,
          createdBlock: '9007199254740995',
          createdTimestamp: '1756500000000',
          validTokenIds: [{ start: '1', end: MAX_UINT64_STR }],
          standards,
          customData: '',
          isArchived: false,
          mintEscrowAddress: TEST_ADDR,
          collectionMetadata: { uri: 'ipfs://QmTestCollection', customData: '' },
          tokenMetadata: [],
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
            canAddMoreCosmosCoinWrapperPaths: []
          },
          defaultBalances: {
            balances: [],
            outgoingApprovals: [],
            incomingApprovals: [],
            autoApproveSelfInitiatedOutgoingTransfers: true,
            autoApproveSelfInitiatedIncomingTransfers: true,
            autoApproveAllIncomingTransfers: true,
            userPermissions: {
              canUpdateOutgoingApprovals: [],
              canUpdateIncomingApprovals: [],
              canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
              canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
              canUpdateAutoApproveAllIncomingTransfers: []
            }
          },
          updateHistory: [],
          cosmosCoinWrapperPaths: [],
          aliasPaths: [],
          invariants: {
            noCustomOwnershipTimes: true,
            maxSupplyPerId: '0',
            noForcefulPostMintTransfers: true,
            disablePoolCreation: true
          },
          activity: [],
          owners: [],
          challengeTrackers: [],
          approvalTrackers: [],
          listings: [],
          claims: []
        });

        // ── BitBadgesAPI routes ────────────────────────────────────────────
        if (parsed.pathname === '/api/v0/collection/42' && req.method === 'GET') {
          return sendJson(200, {
            collection: makeMockCollection(['Fungible Tokens']),
            metadata: {
              fetchedAt: '1756500000000',
              fetchedAtBlock: '9007199254740995',
              name: 'Mock Collection',
              description: 'Mock collection metadata',
              image: 'ipfs://QmMockImage'
            }
          });
        }

        if (parsed.pathname === '/api/v0/collections' && req.method === 'POST') {
          return sendJson(200, {
            collections: [makeMockCollection(['NFTs'])]
          });
        }

        if (parsed.pathname === '/api/v0/user' && req.method === 'GET') {
          return sendJson(200, {
            account: {
              _docId: TEST_ADDR,
              address: TEST_ADDR,
              bitbadgesAddress: TEST_ADDR,
              ethAddress: TEST_ETH,
              publicKey: '',
              pubKeyType: 'secp256k1',
              accountNumber: HUGE_ACCOUNT_NUM,
              sequence: HUGE_SEQUENCE,
              balances: [],
              collected: [],
              activity: [],
              challengeTrackers: [],
              approvalTrackers: [],
              siwbbRequests: [],
              chain: 'Cosmos'
            }
          });
        }

        if (parsed.pathname === `/api/v0/account/${TEST_ADDR}/balances` && req.method === 'GET') {
          return sendJson(200, {
            docs: [
              {
                _docId: `42:${TEST_ADDR}`,
                collectionId: '42',
                bitbadgesAddress: TEST_ADDR,
                updateHistory: [],
                balances: [
                  {
                    amount: HUGE_BALANCE_AMT,
                    tokenIds: [{ start: '1', end: '5' }],
                    ownershipTimes: [{ start: '1', end: MAX_UINT64_STR }]
                  }
                ],
                incomingApprovals: [],
                outgoingApprovals: [],
                autoApproveSelfInitiatedOutgoingTransfers: true,
                autoApproveSelfInitiatedIncomingTransfers: true,
                autoApproveAllIncomingTransfers: true,
                userPermissions: {
                  canUpdateOutgoingApprovals: [],
                  canUpdateIncomingApprovals: [],
                  canUpdateAutoApproveSelfInitiatedOutgoingTransfers: [],
                  canUpdateAutoApproveSelfInitiatedIncomingTransfers: [],
                  canUpdateAutoApproveAllIncomingTransfers: []
                }
              }
            ],
            pagination: { bookmark: 'bm-balances-page-2', hasMore: true }
          });
        }

        if (parsed.pathname === `/api/v0/collection/42/1/balance/${TEST_ADDR}` && req.method === 'GET') {
          return sendJson(200, {
            balance: HUGE_BALANCE_AMT
          });
        }

        if (parsed.pathname === '/api/v0/collection/42/1/activity' && req.method === 'GET') {
          return sendJson(200, {
            activity: [
              {
                _docId: 'act-1',
                collectionId: '42',
                from: 'Mint',
                to: [TEST_ADDR],
                initiatedBy: TEST_ADDR,
                balances: [
                  {
                    amount: HUGE_BALANCE_AMT,
                    tokenIds: [{ start: '1', end: '1' }],
                    ownershipTimes: [{ start: '1', end: MAX_UINT64_STR }]
                  }
                ],
                timestamp: '1756500000000',
                block: '100000',
                txHash: 'ABCDEF0123456789'
              }
            ],
            pagination: { bookmark: 'bm-activity-page-2', hasMore: true }
          });
        }

        if (parsed.pathname === '/api/v0/swap/chains' && req.method === 'GET') {
          return sendJson(200, {
            chains: [{ chain_id: 'bitbadges-1', chain_name: 'bitbadges', is_testnet: false }]
          });
        }

        if (parsed.pathname === '/api/v0/swap/status' && req.method === 'GET') {
          return sendJson(200, {
            state: 'STATE_COMPLETED_SUCCESS',
            transfers: []
          });
        }

        if (parsed.pathname === '/api/v0/claim/claim-xyz' && req.method === 'GET') {
          return sendJson(200, {
            claim: {
              _docId: 'claim-xyz',
              claimId: 'claim-xyz',
              createdBy: TEST_ADDR,
              approach: 'in-site',
              plugins: [],
              assignMethod: 'firstComeFirstServe',
              maxUses: '100',
              claimAttempted: false
            }
          });
        }

        if (parsed.pathname === '/api/v0/auth/status' && req.method === 'POST') {
          return sendJson(200, {
            signedIn: true,
            address: TEST_ADDR
          });
        }

        if (parsed.pathname === '/api/v0/broadcast' && req.method === 'POST') {
          return sendJson(200, {
            tx_response: {
              txhash: 'DEADBEEF'.repeat(8),
              code: 0,
              raw_log: ''
            }
          });
        }

        if (parsed.pathname === '/api/v0/simulate' && req.method === 'POST') {
          return sendJson(200, {
            gas_info: { gas_wanted: '350000', gas_used: '210000' },
            result: { events: [] }
          });
        }

        // ── node-rest-api LCD routes ───────────────────────────────────────
        if (parsed.pathname === generateEndpointAccount(TEST_ADDR) && req.method === 'GET') {
          return sendJson(200, {
            account: {
              '@type': '/cosmos.auth.v1beta1.BaseAccount',
              base_account: {
                address: TEST_ADDR,
                account_number: HUGE_ACCOUNT_NUM,
                sequence: HUGE_SEQUENCE
              }
            }
          });
        }

        if (parsed.pathname === generateEndpointBalances(TEST_ADDR) && req.method === 'GET') {
          return sendJson(200, {
            balances: [{ denom: 'ubadge', amount: '1000000000' }],
            pagination: { next_key: '', total: 1 }
          });
        }

        if (parsed.pathname === generateEndpointBroadcast() && req.method === 'POST') {
          return sendJson(200, {
            tx_response: { txhash: '00112233'.repeat(8), code: 0 }
          });
        }

        if (parsed.pathname === generateEndpointProposals() && req.method === 'GET') {
          return sendJson(200, {
            proposals: [
              {
                proposal_id: '7',
                content: { '@type': '/cosmos.gov.v1beta1.TextProposal', title: 'Upgrade', description: 'Test' },
                status: ProposalStatus.Voting,
                final_tally_result: { yes: '100', abstain: '0', no: '0', no_with_veto: '0' },
                submit_time: '2026-01-01T00:00:00Z',
                deposit_end_time: '2026-01-02T00:00:00Z',
                total_deposit: [{ denom: 'ubadge', amount: '1000000000' }],
                voting_start_time: '2026-01-02T00:00:00Z',
                voting_end_time: '2026-01-09T00:00:00Z'
              }
            ],
            pagination: { next_key: '', total: 1 }
          });
        }

        if (parsed.pathname === generateEndpointProposalTally('7') && req.method === 'GET') {
          return sendJson(200, {
            tally: { yes: '5000000000', abstain: '0', no: '0', no_with_veto: '0' }
          });
        }

        if (parsed.pathname === generateEndpointIBCChannels() && req.method === 'GET') {
          return sendJson(200, {
            channels: [
              {
                state: 'STATE_OPEN',
                ordering: 'ORDER_UNORDERED',
                counterparty: { port_id: 'transfer', channel_id: 'channel-9' },
                connection_hops: ['connection-0'],
                version: 'ics20-1',
                port_id: 'transfer',
                channel_id: 'channel-0'
              }
            ],
            pagination: { total: '1' },
            height: { revision_number: '1', revision_height: '12345' }
          });
        }

        if (parsed.pathname === generateEndpointGetValidators() && req.method === 'GET') {
          return sendJson(200, {
            validators: [{ operator_address: 'bbvaloper1test', status: 'BOND_STATUS_BONDED', tokens: '1000000000000' }],
            pagination: { next_key: '', total: 1 }
          });
        }

        if (parsed.pathname === generateEndpointGetDelegations(TEST_ADDR) && req.method === 'GET') {
          return sendJson(200, {
            delegation_responses: [
              {
                balance: { denom: 'ubadge', amount: '5000000000' },
                delegation: { delegator_address: TEST_ADDR, validator_address: 'bbvaloper1test', shares: '5000000000.0' }
              }
            ],
            pagination: { next_key: '', total: 1 }
          });
        }

        if (parsed.pathname === generateEndpointGetUndelegations(TEST_ADDR) && req.method === 'GET') {
          return sendJson(200, {
            unbonding_responses: [],
            pagination: { next_key: '', total: '0' }
          });
        }

        if (parsed.pathname === generateEndpointDistributionRewardsByAddress(TEST_ADDR) && req.method === 'GET') {
          return sendJson(200, {
            rewards: [{ validator_address: 'bbvaloper1test', reward: [{ denom: 'ubadge', amount: '123456789' }] }],
            total: [{ denom: 'ubadge', amount: '123456789' }]
          });
        }

        return sendJson(404, { errorMessage: `Unhandled mock route: ${req.method} ${parsed.pathname}` });
      });
    });

    server.keepAliveTimeout = 60_000;
    server.headersTimeout = 65_000;

    // Warm lazy typia validator chunks before opening HTTP sockets so cold-cache
    // on-demand ts-jest compilation cannot stall the event loop mid-request.
    await Promise.all([import('@/api-indexer/apiPayloadValidators.js'), import('@/api-indexer/modelPayloadValidators.js')]);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  beforeEach(() => {
    requests.length = 0;
    nextErrorOverride = null;
  });

  function makeApi() {
    return new BitBadgesAPI<bigint>({
      apiUrl: baseUrl,
      apiKey: TEST_API_KEY,
      convertFunction: BigIntify
    });
  }

  describe('BitBadgesAPI request/response & BigInt hydration contracts', () => {
    it('collection: getCollection & getCollections hydrate uint64 BigInts and send x-api-key', async () => {
      const api = makeApi();
      const single = await api.getCollection('42');
      expect(single.collection.collectionId).toBe('42');
      expect(single.collection.createdBlock).toBe(9007199254740995n);
      expect(single.collection.validTokenIds[0].end).toBe(BigInt(MAX_UINT64_STR));

      const multi = await api.getCollections({ collectionsToFetch: [{ collectionId: '42' }] });
      expect(multi.collections).toHaveLength(1);
      expect(multi.collections[0]!.collectionId).toBe('42');
      expect(multi.collections[0]!.createdBlock).toBe(9007199254740995n);

      expect(requests[0].method).toBe('GET');
      expect(requests[0].pathname).toBe('/api/v0/collection/42');
      expect(requests[0].headers['x-api-key']).toBe(TEST_API_KEY);

      expect(requests[1].method).toBe('POST');
      expect(requests[1].pathname).toBe('/api/v0/collections');
      expect(requests[1].headers['x-api-key']).toBe(TEST_API_KEY);
    });

    it('account: getAccount hydrates > 2^53 post-v34 accountNumber and nanosecond sequence losslessly', async () => {
      const api = makeApi();
      const res = await api.getAccount({ address: TEST_ADDR });
      expect(res.account.accountNumber).toBe(BigInt(HUGE_ACCOUNT_NUM));
      expect(res.account.sequence).toBe(BigInt(HUGE_SEQUENCE));
      expect(res.account.bitbadgesAddress).toBe(TEST_ADDR);

      expect(requests[0].method).toBe('GET');
      expect(requests[0].pathname).toBe('/api/v0/user');
      expect(requests[0].query.address).toBe(TEST_ADDR);
      expect(requests[0].headers['x-api-key']).toBe(TEST_API_KEY);
    });

    it('balances: getUserBalances & getBalanceByAddressSpecificToken preserve > 2^53 amounts, query params, and pagination bookmarks', async () => {
      const api = makeApi();
      const list = await api.getUserBalances(TEST_ADDR, { bookmark: 'bm-start', limit: 25 });
      expect(list.docs).toHaveLength(1);
      expect(list.docs[0].balances[0].amount).toBe(BigInt(HUGE_BALANCE_AMT));
      expect(list.docs[0].balances[0].ownershipTimes[0].end).toBe(BigInt(MAX_UINT64_STR));
      expect(list.pagination).toEqual({ bookmark: 'bm-balances-page-2', hasMore: true });

      expect(requests[0].method).toBe('GET');
      expect(requests[0].pathname).toBe(`/api/v0/account/${TEST_ADDR}/balances`);
      expect(requests[0].query).toEqual({ bookmark: 'bm-start', limit: '25' });

      const specific = await api.getBalanceByAddressSpecificToken('42', 1n, TEST_ADDR, undefined, { time: 1756500000000n });
      expect(specific.balance).toBe(BigInt(HUGE_BALANCE_AMT));
      expect(requests[1].method).toBe('GET');
      expect(requests[1].pathname).toBe(`/api/v0/collection/42/1/balance/${TEST_ADDR}`);
      expect(requests[1].query.time).toBe('1756500000000');
    });

    it('activity: getTokenActivity forwards bookmark and hydrates BigInt amounts + pagination', async () => {
      const api = makeApi();
      const res = await api.getTokenActivity('42', 1n, { bookmark: 'bm-act-1' });
      expect(res.activity).toHaveLength(1);
      expect(res.activity[0].balances[0].amount).toBe(BigInt(HUGE_BALANCE_AMT));
      expect(res.pagination).toEqual({ bookmark: 'bm-activity-page-2', hasMore: true });

      expect(requests[0].method).toBe('GET');
      expect(requests[0].pathname).toBe('/api/v0/collection/42/1/activity');
      expect(requests[0].query.bookmark).toBe('bm-act-1');
    });

    it('swaps: getSwapChains and getSwapStatus hit consolidated /api/v0/swap/* routes with query params', async () => {
      const api = makeApi();
      const chains = await api.getSwapChains({});
      expect((chains as any).chains).toHaveLength(1);

      const status = await api.getSwapStatus({ txHash: 'AABBCC', chainId: 'bitbadges-1' });
      expect((status as any).state).toBe('STATE_COMPLETED_SUCCESS');

      expect(requests[0].method).toBe('GET');
      expect(requests[0].pathname).toBe('/api/v0/swap/chains');
      expect(requests[1].method).toBe('GET');
      expect(requests[1].pathname).toBe('/api/v0/swap/status');
      expect(requests[1].query).toEqual({ txHash: 'AABBCC', chainId: 'bitbadges-1' });
    });

    it('claims: getClaim hits /api/v0/claim/:id and hydrates response', async () => {
      const api = makeApi();
      const res = await api.getClaim('claim-xyz');
      expect((res as any).claim.claimId).toBe('claim-xyz');
      expect(requests[0].method).toBe('GET');
      expect(requests[0].pathname).toBe('/api/v0/claim/claim-xyz');
    });

    it('auth: checkIfSignedIn sends Authorization Bearer token when setAccessToken is used', async () => {
      const api = makeApi();
      api.setAccessToken(TEST_BEARER);
      const res = await api.checkIfSignedIn({});
      expect((res as any).signedIn).toBe(true);
      expect(requests[0].method).toBe('POST');
      expect(requests[0].pathname).toBe('/api/v0/auth/status');
      expect(requests[0].headers['authorization']).toBe(`Bearer ${TEST_BEARER}`);
      expect(requests[0].headers['x-api-key']).toBe(TEST_API_KEY);

      api.unsetAccessToken();
      await api.checkIfSignedIn({});
      expect(requests[1].headers['authorization']).toBeUndefined();
    });

    it('broadcast & simulate: POST /api/v0/broadcast and /api/v0/simulate forward exact body', async () => {
      const api = makeApi();
      const bc = await api.broadcastTx({ tx_bytes: 'AAAA', mode: BroadcastMode.Sync } as any);
      expect((bc as any).tx_response.code).toBe(0);

      const sim = await api.simulateTx({ tx_bytes: 'AAAA' } as any);
      expect((sim as any).gas_info.gas_used).toBe('210000');

      expect(requests[0].method).toBe('POST');
      expect(requests[0].pathname).toBe('/api/v0/broadcast');
      expect(requests[0].bodyJson).toEqual({ tx_bytes: 'AAAA', mode: BroadcastMode.Sync });

      expect(requests[1].method).toBe('POST');
      expect(requests[1].pathname).toBe('/api/v0/simulate');
      expect(requests[1].bodyJson).toEqual({ tx_bytes: 'AAAA' });
    });

    it.each([
      { status: 400, errorMessage: 'Bad Request: invalid collectionId' },
      { status: 401, errorMessage: 'Unauthorized API key', unauthorized: true },
      { status: 402, errorMessage: 'Out of API credits' },
      { status: 404, errorMessage: 'Collection not found' },
      { status: 429, errorMessage: 'Rate limit exceeded', headers: { 'retry-after': '17' }, expectedRetryAfter: 17 },
      { status: 500, errorMessage: 'Internal Server Error' }
    ])('propagates HTTP $status with non-enumerable httpStatus, errorMessage, retryAfter, and zero API key leaks', async (tc) => {
      const api = makeApi();
      nextErrorOverride = {
        status: tc.status,
        body: { errorMessage: tc.errorMessage, ...(tc.unauthorized ? { unauthorized: true } : {}) },
        headers: tc.headers
      };

      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      let caught: any;
      try {
        await api.getCollection('42');
      } catch (e) {
        caught = e;
      } finally {
        const logged = JSON.stringify(errSpy.mock.calls);
        errSpy.mockRestore();
        expect(logged).not.toContain(TEST_API_KEY);
      }

      expect(caught).toBeDefined();
      expect(caught.errorMessage).toBe(tc.errorMessage);
      expect(caught.httpStatus).toBe(tc.status);
      if (tc.expectedRetryAfter !== undefined) {
        expect(caught.retryAfter).toBe(tc.expectedRetryAfter);
      }
      expect(JSON.stringify(caught)).not.toContain(TEST_API_KEY);
    });
  });

  describe('node-rest-api LCD endpoint contracts over HTTP', () => {
    it('account, balances, broadcast, gov, ibc, and staking endpoints round-trip against mock LCD server', async () => {
      const client = axios.create({ baseURL: baseUrl });

      // Account
      const acctRes = await client.get(generateEndpointAccount(TEST_ADDR));
      expect(acctRes.data.account.base_account.account_number).toBe(HUGE_ACCOUNT_NUM);
      expect(acctRes.data.account.base_account.sequence).toBe(HUGE_SEQUENCE);

      // Balances (9-decimal ubadge)
      const balRes = await client.get(generateEndpointBalances(TEST_ADDR));
      expect(balRes.data.balances[0]).toEqual({ denom: 'ubadge', amount: '1000000000' });

      // Broadcast POST body builder
      const rawTx = new TxRaw({
        bodyBytes: new Uint8Array([1, 2, 3]),
        authInfoBytes: new Uint8Array([4, 5]),
        signatures: [new Uint8Array([6, 7])]
      });
      const postBody = generatePostBodyBroadcast({ message: rawTx, path: TxRaw.typeName }, BroadcastMode.Sync);
      const parsedBody = JSON.parse(postBody);
      expect(parsedBody.mode).toBe(BroadcastMode.Sync);
      expect(Array.isArray(parsedBody.tx_bytes)).toBe(true);
      expect(parsedBody.tx_bytes).toEqual(Array.from(rawTx.toBinary()));

      const bcRes = await client.post(generateEndpointBroadcast(), postBody, {
        headers: { 'Content-Type': 'application/json' }
      });
      expect(bcRes.data.tx_response.code).toBe(0);

      // Gov
      const propsRes = await client.get(generateEndpointProposals());
      expect(propsRes.data.proposals[0].status).toBe(ProposalStatus.Voting);
      const tallyRes = await client.get(generateEndpointProposalTally('7'));
      expect(tallyRes.data.tally.yes).toBe('5000000000');

      // IBC
      const ibcRes = await client.get(generateEndpointIBCChannels());
      expect(ibcRes.data.channels[0].channel_id).toBe('channel-0');

      // Staking & Distribution
      const valsRes = await client.get(generateEndpointGetValidators());
      expect(valsRes.data.validators[0].operator_address).toBe('bbvaloper1test');
      const delsRes = await client.get(generateEndpointGetDelegations(TEST_ADDR));
      expect(delsRes.data.delegation_responses[0].balance.denom).toBe('ubadge');
      const undelsRes = await client.get(generateEndpointGetUndelegations(TEST_ADDR));
      expect(undelsRes.data.unbonding_responses).toEqual([]);
      const rewardsRes = await client.get(generateEndpointDistributionRewardsByAddress(TEST_ADDR));
      expect(rewardsRes.data.total[0].amount).toBe('123456789');

      // Verify every single LCD path was hit accurately
      const hitPaths = requests.map((r) => `${r.method} ${r.pathname}`);
      expect(hitPaths).toEqual([
        `GET /cosmos/auth/v1beta1/accounts/${TEST_ADDR}`,
        `GET /cosmos/bank/v1beta1/balances/${TEST_ADDR}`,
        'POST /cosmos/tx/v1beta1/txs',
        'GET /cosmos/gov/v1beta1/proposals',
        'GET /cosmos/gov/v1beta1/proposals/7/tally',
        'GET /ibc/core/channel/v1/channels',
        'GET /cosmos/staking/v1beta1/validators',
        `GET /cosmos/staking/v1beta1/delegations/${TEST_ADDR}`,
        `GET /cosmos/staking/v1beta1/delegators/${TEST_ADDR}/unbonding_delegations`,
        `GET /cosmos/distribution/v1beta1/delegators/${TEST_ADDR}/rewards`
      ]);
    });
  });
});
