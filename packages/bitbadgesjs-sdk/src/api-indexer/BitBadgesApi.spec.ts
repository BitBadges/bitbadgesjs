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
    const sampleStatusPayload = {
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
      pendingUpgrade: { name: 'v38', height: 6_000_000 }
    };

    afterEach(() => {
      resetDefaultChainProtocolVersion();
    });

    it('preserves protocolVersion, chainProtocolVersion, and pendingUpgrade while staying SSR-safe by default in Node', async () => {
      const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
      const prevWindow = (globalThis as any).window;
      try {
        delete (globalThis as any).window;
        const api = new BitBadgesAPI({ apiUrl: 'http://localhost:3001' });
        (api as any).axios.get = jest.fn().mockResolvedValue({ data: sampleStatusPayload });

        const res = await api.getStatus();
        expect(res.protocolVersion).toBe(37);
        expect(res.chainProtocolVersion).toBe(37);
        expect(res.pendingUpgrade).toEqual({ name: 'v38', height: 6_000_000 });
        expect(res.status.block.height).toBe(5_000_000n);
        // Default SSR-safe behavior: does not mutate module-global default when window is undefined
        expect(getDefaultChainProtocolVersion()).toBe(36);
      } finally {
        if (hadWindow) {
          (globalThis as any).window = prevWindow;
        } else {
          delete (globalThis as any).window;
        }
      }
    });

    it('auto-syncs in browser environments when unpinned, respects explicit pins, and ignores Thorchain status', async () => {
      const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
      const prevWindow = (globalThis as any).window;
      try {
        (globalThis as any).window = {};
        const api = new BitBadgesAPI({ apiUrl: 'http://localhost:3001' });
        (api as any).axios.get = jest.fn().mockResolvedValue({ data: sampleStatusPayload });

        // Thorchain status must not overwrite BitBadges chain protocol version
        await api.getStatus({ chain: 'Thorchain' });
        expect(getDefaultChainProtocolVersion()).toBe(36);

        // BitBadges status auto-syncs in browser when unpinned
        await api.getStatus();
        expect(getDefaultChainProtocolVersion()).toBe(37);

        // Explicit pin takes precedence over auto-sync
        setDefaultChainProtocolVersion(36);
        await api.getStatus();
        expect(getDefaultChainProtocolVersion()).toBe(36);

        // Opt-out via autoSyncProtocolVersion: false
        resetDefaultChainProtocolVersion();
        const optOutApi = new BitBadgesAPI({ apiUrl: 'http://localhost:3001', autoSyncProtocolVersion: false });
        (optOutApi as any).axios.get = jest.fn().mockResolvedValue({ data: sampleStatusPayload });
        await optOutApi.getStatus();
        expect(getDefaultChainProtocolVersion()).toBe(36);
      } finally {
        if (hadWindow) {
          (globalThis as any).window = prevWindow;
        } else {
          delete (globalThis as any).window;
        }
      }
    });

    it('supports explicit autoSyncProtocolVersion: true and detectAndSyncChainProtocolVersion(api) in Node', async () => {
      const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
      const prevWindow = (globalThis as any).window;
      try {
        delete (globalThis as any).window;

        const optInApi = new BitBadgesAPI({ apiUrl: 'http://localhost:3001', autoSyncProtocolVersion: true });
        (optInApi as any).axios.get = jest.fn().mockResolvedValue({ data: sampleStatusPayload });
        await optInApi.getStatus();
        expect(getDefaultChainProtocolVersion()).toBe(37);

        // Explicit pin still takes precedence even with autoSyncProtocolVersion: true
        setDefaultChainProtocolVersion(36);
        await optInApi.getStatus();
        expect(getDefaultChainProtocolVersion()).toBe(36);

        // Explicit helper works end-to-end with a default BitBadgesAPI in Node
        resetDefaultChainProtocolVersion();
        const defaultApi = new BitBadgesAPI({ apiUrl: 'http://localhost:3001' });
        (defaultApi as any).axios.get = jest.fn().mockResolvedValue({ data: sampleStatusPayload });
        const detected = await detectAndSyncChainProtocolVersion(defaultApi);
        expect(detected).toEqual({
          protocolVersion: 37,
          reportedProtocolVersion: 37,
          pendingUpgrade: { name: 'v38', height: 6_000_000 },
          synced: true,
          pinned: false
        });
        expect(getDefaultChainProtocolVersion()).toBe(37);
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
