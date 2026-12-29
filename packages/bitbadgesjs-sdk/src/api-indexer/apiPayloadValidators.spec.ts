import { TypeGuardError } from 'typia';
import { BitBadgesAPI } from './BitBadgesApi.js';
import { BitBadgesCollection } from './BitBadgesCollection.js';
import { BitBadgesUserInfo } from './BitBadgesUserInfo.js';
import { assertString, assertValidApiPayload, validateApiPayload } from './apiPayloadValidators.js';
import { assertValidModelPayload, validateModelPayload } from './modelPayloadValidators.js';

describe('consolidated typia API & model payload validators', () => {
  describe('validateApiPayload / assertValidApiPayload', () => {
    it('accepts valid payloads across simple, nested, generic, and required-field schemas', () => {
      expect(validateApiPayload('iGetStatusPayload', {})).toEqual({ success: true, data: {} });
      expect(validateApiPayload('iGetSearchPayload', { noCollections: true, specificCollectionId: '42' })).toEqual({
        success: true,
        data: { noCollections: true, specificCollectionId: '42' }
      });
      expect(validateApiPayload('iGetSwapStatusPayload', { txHash: 'AABB', chainId: 'bitbadges-1' })).toEqual({
        success: true,
        data: { txHash: 'AABB', chainId: 'bitbadges-1' }
      });
      expect(validateApiPayload('iGetGatedContentForClaimPayload', {})).toEqual({ success: true, data: {} });
      expect(() => assertValidApiPayload('iGetStatusPayload', {})).not.toThrow();
    });

    it('strips the internal .payload prefix from nested field error paths', () => {
      const res = validateApiPayload('iGetSearchPayload', { noCollections: 'yes', specificCollectionId: 12345 });
      expect(res.success).toBe(false);
      if (res.success) return;

      expect(res.errors.length).toBeGreaterThanOrEqual(2);
      expect(res.errors.map((e) => e.path)).toEqual(expect.arrayContaining(['$input.noCollections', '$input.specificCollectionId']));
      for (const err of res.errors) {
        expect(err.path).not.toMatch(/^\$input\.payload\b/);
      }
    });

    it('strips the internal .payload prefix on root non-object and undefined payload errors', () => {
      const nonObjectRes = validateApiPayload('iGetGatedContentForClaimPayload', 'not-an-object');
      expect(nonObjectRes.success).toBe(false);
      if (!nonObjectRes.success) {
        expect(nonObjectRes.errors[0].path).toBe('$input');
        expect(nonObjectRes.errors[0].value).toBe('not-an-object');
      }

      const undefinedRes = validateApiPayload('iGetSwapStatusPayload', undefined);
      expect(undefinedRes.success).toBe(false);
      if (!undefinedRes.success) {
        expect(undefinedRes.errors[0].path).toBe('$input');
      }
    });

    it('throws exact "Invalid payload: <JSON>" error format on invalid input', () => {
      let thrown: Error | undefined;
      try {
        assertValidApiPayload('iGetSwapStatusPayload', { txHash: 999, chainId: 'bitbadges-1' });
      } catch (err) {
        thrown = err as Error;
      }

      expect(thrown).toBeInstanceOf(Error);
      expect(thrown!.message.startsWith('Invalid payload: ')).toBe(true);
      const parsed = JSON.parse(thrown!.message.slice('Invalid payload: '.length));
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed[0].path).toBe('$input.txHash');
      expect(parsed[0].expected).toBe('string');
      expect(parsed[0].value).toBe(999);
    });
  });

  describe('validateModelPayload / assertValidModelPayload', () => {
    it('accepts valid collection & account payloads', () => {
      expect(validateModelPayload('iGetAccountPayload', { address: 'bb1test' })).toEqual({
        success: true,
        data: { address: 'bb1test' }
      });
      expect(validateModelPayload('iGetAccountsPayload', { accountsToFetch: [{ address: 'bb1test' }] })).toEqual({
        success: true,
        data: { accountsToFetch: [{ address: 'bb1test' }] }
      });
      expect(validateModelPayload('iGetCollectionsPayload', { collectionsToFetch: [{ collectionId: '42' }] })).toEqual({
        success: true,
        data: { collectionsToFetch: [{ collectionId: '42' }] }
      });
      expect(validateModelPayload('iGetBalanceByAddressPayload', {})).toEqual({ success: true, data: {} });
      expect(() => assertValidModelPayload('iRefreshMetadataPayload', {})).not.toThrow();
    });

    it('reports exact stripped paths for deeply nested array-element errors', () => {
      const res = validateModelPayload('iGetAccountsPayload', {
        accountsToFetch: [{ address: 42 }]
      });
      expect(res.success).toBe(false);
      if (res.success) return;

      expect(res.errors[0].path).toBe('$input.accountsToFetch[0].address');
      expect(res.errors[0].value).toBe(42);
      for (const err of res.errors) {
        expect(err.path).not.toMatch(/^\$input\.payload\b/);
      }
    });

    it('throws exact "Invalid payload: <JSON>" error format on invalid model payloads', () => {
      let thrown: Error | undefined;
      try {
        assertValidModelPayload('iGetCollectionsPayload', { collectionsToFetch: 'not-an-array' });
      } catch (err) {
        thrown = err as Error;
      }

      expect(thrown).toBeInstanceOf(Error);
      expect(thrown!.message.startsWith('Invalid payload: ')).toBe(true);
      const parsed = JSON.parse(thrown!.message.slice('Invalid payload: '.length));
      expect(parsed[0].path).toBe('$input.collectionsToFetch');
    });
  });

  describe('assertString (typia.assert<string> parity)', () => {
    it('accepts strings and throws typia TypeGuardError for non-strings', () => {
      expect(assertString('attempt-123')).toBe('attempt-123');
      expect(assertString('')).toBe('');

      let thrown: any;
      try {
        assertString(123 as any);
      } catch (err) {
        thrown = err;
      }

      expect(thrown).toBeInstanceOf(TypeGuardError);
      expect(thrown.method).toBe('typia.assert');
      expect(thrown.path).toBe('$input');
      expect(thrown.expected).toBe('string');
      expect(thrown.value).toBe(123);
    });
  });

  describe('end-to-end client & model error semantics', () => {
    it('rejects invalid payloads before axios on BitBadgesAPI, BitBadgesCollection, and BitBadgesUserInfo', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const api = new BitBadgesAPI({ apiUrl: 'http://localhost:3001' });
        const getMock = jest.fn();
        const postMock = jest.fn();
        (api as any).axios.get = getMock;
        (api as any).axios.post = postMock;

        await expect(api.getStatus('bad' as any)).rejects.toThrow(/^Invalid payload: \[\{"path":"\$input"/);
        await expect(api.getClaimAttemptStatus(123 as any)).rejects.toMatchObject({
          method: 'typia.assert',
          path: '$input',
          expected: 'string',
          value: 123
        });
        await expect(BitBadgesCollection.GetCollections(api, { collectionsToFetch: 'bad' } as any)).rejects.toThrow(
          /^Invalid payload: \[\{"path":"\$input\.collectionsToFetch"/
        );
        await expect(BitBadgesUserInfo.GetAccount(api, { address: 123 } as any)).rejects.toThrow(
          /^Invalid payload: \[\{"path":"\$input\.address"/
        );

        expect(getMock).not.toHaveBeenCalled();
        expect(postMock).not.toHaveBeenCalled();
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });
  });

  describe('lazy-loading isolation', () => {
    it('does not eagerly load apiPayloadValidators or modelPayloadValidators when importing SDK entrypoints', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        let apiValidatorsLoaded = false;
        let modelValidatorsLoaded = false;

        await jest.isolateModulesAsync(async () => {
          jest.doMock('./apiPayloadValidators.js', () => {
            apiValidatorsLoaded = true;
            return jest.requireActual('./apiPayloadValidators.js');
          });
          jest.doMock('./modelPayloadValidators.js', () => {
            modelValidatorsLoaded = true;
            return jest.requireActual('./modelPayloadValidators.js');
          });

          // Importing root barrel + API + model modules must NOT load either validator chunk.
          const root = require('../index.js');
          const { BitBadgesAPI: IsolatedApi } = require('./BitBadgesApi.js');
          const { BitBadgesCollection: IsolatedCollection } = require('./BitBadgesCollection.js');
          const { BitBadgesUserInfo: IsolatedUserInfo } = require('./BitBadgesUserInfo.js');

          expect(typeof root.BitBadgesAPI).toBe('function');
          expect(typeof IsolatedCollection).toBe('function');
          expect(typeof IsolatedUserInfo).toBe('function');
          expect(apiValidatorsLoaded).toBe(false);
          expect(modelValidatorsLoaded).toBe(false);

          const api = new IsolatedApi({ apiUrl: 'http://localhost:3001' });
          (api as any).axios.get = jest.fn();
          (api as any).axios.post = jest.fn();

          // Instantiating BitBadgesAPI also must NOT load either validator chunk.
          expect(apiValidatorsLoaded).toBe(false);
          expect(modelValidatorsLoaded).toBe(false);

          // Invoking a model method loads ONLY modelPayloadValidators, not apiPayloadValidators.
          await expect(IsolatedUserInfo.GetAccount(api, { address: 123 } as any)).rejects.toThrow('Invalid payload:');
          expect(modelValidatorsLoaded).toBe(true);
          expect(apiValidatorsLoaded).toBe(false);

          // Now invoking a BitBadgesAPI method lazily loads apiPayloadValidators.
          await expect(api.getStatus('bad' as any)).rejects.toThrow('Invalid payload:');
          expect(apiValidatorsLoaded).toBe(true);
        });
      } finally {
        consoleErrorSpy.mockRestore();
      }
    }, 60_000);

    it('recovers from transient dynamic-import failures on subsequent calls for both validator loaders', async () => {
      await jest.isolateModulesAsync(async () => {
        let apiAttempts = 0;
        let modelAttempts = 0;
        const apiAssertSpy = jest.fn();
        const modelAssertSpy = jest.fn();

        jest.doMock('./apiPayloadValidators.js', () => {
          apiAttempts += 1;
          if (apiAttempts === 1) {
            throw new Error('transient api chunk failure');
          }
          return {
            assertValidApiPayload: apiAssertSpy,
            assertString: jest.fn((v: string) => v)
          };
        });

        jest.doMock('./modelPayloadValidators.js', () => {
          modelAttempts += 1;
          if (modelAttempts === 1) {
            throw new Error('transient model chunk failure');
          }
          return {
            assertValidModelPayload: modelAssertSpy
          };
        });

        const { assertValidApiPayload: lazyAssertApi } = require('./validateApiPayload.js');
        const { assertValidModelPayload: lazyAssertModel } = require('./validateModelPayload.js');

        await expect(lazyAssertApi('iGetStatusPayload', {})).rejects.toThrow('transient api chunk failure');
        await lazyAssertApi('iGetStatusPayload', {});
        expect(apiAttempts).toBe(2);
        expect(apiAssertSpy).toHaveBeenCalledWith('iGetStatusPayload', {});

        await expect(lazyAssertModel('iGetAccountPayload', {})).rejects.toThrow('transient model chunk failure');
        await lazyAssertModel('iGetAccountPayload', {});
        expect(modelAttempts).toBe(2);
        expect(modelAssertSpy).toHaveBeenCalledWith('iGetAccountPayload', {});
      });
    });
  });
});
