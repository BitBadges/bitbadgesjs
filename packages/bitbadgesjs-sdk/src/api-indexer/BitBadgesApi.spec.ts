import { BitBadgesAPI, BitBadgesAdminAPI } from './BitBadgesApi.js';
import { BitBadgesCollection } from './BitBadgesCollection.js';
import {
  detectAndSyncChainProtocolVersion,
  getDefaultChainProtocolVersion,
  resetDefaultChainProtocolVersion,
  setDefaultChainProtocolVersion
} from '../core/protocolVersion.js';

describe('BitBadgesAPI', () => {
  describe('getGatedContentForClaim', () => {
    it('validates the caller-supplied payload rather than a hardcoded empty object', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const api = new BitBadgesAPI({ apiUrl: 'http://localhost:3001' });
        const getMock = jest.fn().mockResolvedValue({ data: { rewards: [] } });
        (api as any).axios.get = getMock;

        // Invalid non-object payload must fail validation before hitting axios.
        await expect(api.getGatedContentForClaim('claim-1', 'not-an-object' as any)).rejects.toThrow('Invalid payload');
        expect(getMock).not.toHaveBeenCalled();

        // Omitted payload defaults to {} and succeeds.
        const omittedRes = await api.getGatedContentForClaim('claim-1');
        expect(omittedRes.rewards).toEqual([]);
        expect(getMock).toHaveBeenCalledTimes(1);
        expect(getMock).toHaveBeenLastCalledWith('http://localhost:3001/api/v0/claims/gatedContent/claim-1', { params: undefined });

        // Explicit valid object payload is forwarded in query params.
        const payload = {};
        const explicitRes = await api.getGatedContentForClaim('claim-1', payload);
        expect(explicitRes.rewards).toEqual([]);
        expect(getMock).toHaveBeenCalledTimes(2);
        expect(getMock).toHaveBeenLastCalledWith('http://localhost:3001/api/v0/claims/gatedContent/claim-1', { params: payload });
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });
  });

  describe('filterTokens', () => {
    it('delegates to FilterTokensInCollection / BitBadgesCollection.FilterTokensInCollection', async () => {
      const api = new BitBadgesAdminAPI({ apiUrl: 'http://localhost:3001' });
      const fakeResponse = { tokenIds: [] } as any;
      const spy = jest.spyOn(BitBadgesCollection, 'FilterTokensInCollection').mockResolvedValueOnce(fakeResponse);

      const payload = { tags: ['rare'] } as any;
      const res = await api.filterTokens('42', payload);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy).toHaveBeenCalledWith(api, '42', payload);
      expect(res).toBe(fakeResponse);

      spy.mockRestore();
    });
  });

  describe('getStatus protocolVersion & pendingUpgrade support', () => {
    const makeStatusPayload = (overrides: Record<string, unknown> = {}) => ({
      status: {
        _docId: 'status',
        block: { height: '5000000', timestamp: '1730000000000', txIndex: '0' },
        nextCollectionId: '10',
        gasPrice: 0.025
      },
      outOfSync: false,
      prices: { ubadge: 0.01 },
      protocolVersion: 37,
      chainProtocolVersion: 37,
      pendingUpgrade: { name: 'v38', height: 6_000_000 },
      ...overrides
    });

    afterEach(() => {
      resetDefaultChainProtocolVersion();
    });

    it('isolates per-instance detectedProtocolVersion & pendingUpgrade across concurrent mainnet/testnet clients without mutating globals by default', async () => {
      const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
      const prevWindow = (globalThis as any).window;
      try {
        // Verify isolation holds in browser environments too (opt-in global auto-sync)
        (globalThis as any).window = {};
        const mainnetApi = new BitBadgesAPI({ apiUrl: 'http://mainnet.local' });
        const testnetApi = new BitBadgesAPI({ apiUrl: 'http://testnet.local' });

        (mainnetApi as any).axios.get = jest.fn().mockResolvedValue({
          data: makeStatusPayload({
            protocolVersion: 36,
            chainProtocolVersion: 36,
            pendingUpgrade: { name: 'v37', height: 5_500_000 }
          })
        });
        (testnetApi as any).axios.get = jest.fn().mockResolvedValue({
          data: makeStatusPayload({
            protocolVersion: 37,
            chainProtocolVersion: 37,
            pendingUpgrade: undefined
          })
        });

        const [mainnetRes, testnetRes] = await Promise.all([mainnetApi.getStatus(), testnetApi.getStatus()]);
        expect(mainnetRes.protocolVersion).toBe(36);
        expect(mainnetRes.pendingUpgrade).toEqual({ name: 'v37', height: 5_500_000 });
        expect(testnetRes.protocolVersion).toBe(37);
        expect(testnetRes.pendingUpgrade).toBeUndefined();
        expect(testnetRes.status.block.height).toBe(5_000_000n);

        // Per-instance fields remain strictly isolated
        expect(mainnetApi.detectedProtocolVersion).toBe(36);
        expect(mainnetApi.pendingUpgrade).toEqual({ name: 'v37', height: 5_500_000 });
        expect(testnetApi.detectedProtocolVersion).toBe(37);
        expect(testnetApi.pendingUpgrade).toBeUndefined();

        // Getter returns a defensive shallow copy
        const pendingCopy = mainnetApi.pendingUpgrade!;
        pendingCopy.name = 'tampered';
        expect(mainnetApi.pendingUpgrade?.name).toBe('v37');

        // Global default is never mutated unless opt-in is enabled
        expect(getDefaultChainProtocolVersion()).toBe(36);
      } finally {
        if (hadWindow) {
          (globalThis as any).window = prevWindow;
        } else {
          delete (globalThis as any).window;
        }
      }
    });

    it('uses monotonic request sequencing so out-of-order getStatus responses never overwrite newer state', async () => {
      const api = new BitBadgesAPI({ apiUrl: 'http://localhost:3001', autoSyncProtocolVersion: true });
      let resolveReq1!: (val: unknown) => void;
      let resolveReq2!: (val: unknown) => void;
      const req1Promise = new Promise((r) => {
        resolveReq1 = r;
      });
      const req2Promise = new Promise((r) => {
        resolveReq2 = r;
      });

      (api as any).axios.get = jest
        .fn()
        .mockReturnValueOnce(req1Promise)
        .mockReturnValueOnce(req2Promise);

      const p1 = api.getStatus();
      const p2 = api.getStatus();

      // Newer request (seq 2) finishes FIRST with v37 & no pending upgrade
      resolveReq2({
        data: makeStatusPayload({
          protocolVersion: 37,
          chainProtocolVersion: 37,
          pendingUpgrade: undefined
        })
      });
      await p2;
      expect(api.detectedProtocolVersion).toBe(37);
      expect(api.pendingUpgrade).toBeUndefined();
      expect(getDefaultChainProtocolVersion()).toBe(37);

      // Stale earlier request (seq 1) finishes SECOND with v36 & old pendingUpgrade
      resolveReq1({
        data: makeStatusPayload({
          protocolVersion: 36,
          chainProtocolVersion: 36,
          pendingUpgrade: { name: 'v37', height: 5_000_000 }
        })
      });
      await p1;

      // Newer state is preserved; stale response did not overwrite pendingUpgrade or downgrade version
      expect(api.detectedProtocolVersion).toBe(37);
      expect(api.pendingUpgrade).toBeUndefined();
      expect(getDefaultChainProtocolVersion()).toBe(37);
    });

    it('skips outOfSync, foreign chain (Thorchain / empty chain), and sub-v36 responses', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const api = new BitBadgesAPI({ apiUrl: 'http://localhost:3001', autoSyncProtocolVersion: true });
        const getMock = jest.fn();
        (api as any).axios.get = getMock;

        // outOfSync: true must not update instance state or global default
        getMock.mockResolvedValueOnce({ data: makeStatusPayload({ outOfSync: true, protocolVersion: 37 }) });
        await api.getStatus({ withOutOfSyncCheck: true });
        expect(api.detectedProtocolVersion).toBeUndefined();
        expect(api.pendingUpgrade).toBeUndefined();
        expect(getDefaultChainProtocolVersion()).toBe(36);

        // Thorchain must not update BitBadges instance state or global default
        getMock.mockResolvedValueOnce({ data: makeStatusPayload({ protocolVersion: 37 }) });
        await api.getStatus({ chain: 'Thorchain' });
        expect(api.detectedProtocolVersion).toBeUndefined();
        expect(getDefaultChainProtocolVersion()).toBe(36);

        // Empty chain string fails closed (rejected by payload validation, never hits axios)
        await expect(api.getStatus({ chain: '' as any })).rejects.toThrow('Invalid payload');
        expect(api.detectedProtocolVersion).toBeUndefined();
        expect(getDefaultChainProtocolVersion()).toBe(36);

        // Sub-baseline (< 36) protocolVersion is ignored
        getMock.mockResolvedValueOnce({ data: makeStatusPayload({ protocolVersion: 1, chainProtocolVersion: 1 }) });
        await api.getStatus();
        expect(api.detectedProtocolVersion).toBeUndefined();
        expect(getDefaultChainProtocolVersion()).toBe(36);
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });

    it('honors opt-in autoSyncProtocolVersion, per-call overrides, explicit pins, and detectAndSyncChainProtocolVersion clientOnly isolation', async () => {
      const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
      const prevWindow = (globalThis as any).window;
      try {
        delete (globalThis as any).window;

        const optInApi = new BitBadgesAPI({ apiUrl: 'http://localhost:3001', autoSyncProtocolVersion: true });
        (optInApi as any).axios.get = jest.fn().mockResolvedValue({ data: makeStatusPayload() });

        // detectAndSyncChainProtocolVersion with clientOnly: true on SSR must NOT bypass clientOnly
        // even when the underlying BitBadgesAPI was constructed with autoSyncProtocolVersion: true
        const ssrRes = await detectAndSyncChainProtocolVersion(optInApi, { clientOnly: true });
        expect(ssrRes).toEqual({
          protocolVersion: 36,
          reportedProtocolVersion: 37,
          pendingUpgrade: { name: 'v38', height: 6_000_000 },
          synced: false,
          pinned: false
        });
        expect(getDefaultChainProtocolVersion()).toBe(36);
        expect(optInApi.detectedProtocolVersion).toBe(37);

        // Per-call option suppresses global auto-sync on opt-in instance
        await optInApi.getStatus(undefined, { autoSyncProtocolVersion: false });
        expect(getDefaultChainProtocolVersion()).toBe(36);

        // Standard opt-in call syncs global default
        await optInApi.getStatus();
        expect(getDefaultChainProtocolVersion()).toBe(37);

        // Explicit pin takes precedence even on opt-in instance
        setDefaultChainProtocolVersion(36);
        await optInApi.getStatus();
        expect(getDefaultChainProtocolVersion()).toBe(36);

        // Explicit helper works end-to-end with a default BitBadgesAPI in Node
        resetDefaultChainProtocolVersion();
        const defaultApi = new BitBadgesAPI({ apiUrl: 'http://localhost:3001' });
        (defaultApi as any).axios.get = jest.fn().mockResolvedValue({ data: makeStatusPayload() });
        const detected = await detectAndSyncChainProtocolVersion(defaultApi);
        expect(detected).toEqual({
          protocolVersion: 37,
          reportedProtocolVersion: 37,
          pendingUpgrade: { name: 'v38', height: 6_000_000 },
          synced: true,
          pinned: false
        });
        expect(getDefaultChainProtocolVersion()).toBe(37);
        expect(defaultApi.detectedProtocolVersion).toBe(37);
      } finally {
        if (hadWindow) {
          (globalThis as any).window = prevWindow;
        } else {
          delete (globalThis as any).window;
        }
      }
    });
  });
});
