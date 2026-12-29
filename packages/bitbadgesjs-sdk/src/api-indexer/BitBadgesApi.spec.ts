import { BitBadgesAPI, BitBadgesAdminAPI } from './BitBadgesApi.js';
import { BitBadgesCollection } from './BitBadgesCollection.js';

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
});
