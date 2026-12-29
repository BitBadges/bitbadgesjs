import { TokenMetadataDetails } from './tokenMetadata.js';
import { Metadata } from './index.js';

describe('TokenMetadataDetails', () => {
  describe('batchUpdateTokenMetadata', () => {
    it('should update existing metadata and add new metadata', () => {
      // Existing metadata
      const existingMetadata = [
        new TokenMetadataDetails({
          tokenIds: [{ start: 1n, end: 5n }],
          metadata: new Metadata({ name: 'Existing Token', description: 'Existing description', image: '' }),
          uri: 'https://example.com/existing',
          customData: 'existing'
        })
      ];

      // New metadata to be added/updated
      const newMetadata = [
        new TokenMetadataDetails({
          tokenIds: [{ start: 3n, end: 7n }],
          metadata: new Metadata({ name: 'Updated Token', description: 'Updated description', image: '' }),
          uri: 'https://example.com/updated',
          customData: 'updated'
        }),
        new TokenMetadataDetails({
          tokenIds: [{ start: 8n, end: 10n }],
          metadata: new Metadata({ name: 'New Token', description: 'New description', image: '' }),
          uri: 'https://example.com/new',
          customData: 'new'
        })
      ];

      const result = TokenMetadataDetails.batchUpdateTokenMetadata(existingMetadata, newMetadata);

      expect(result).toHaveLength(3);

      // Check the updated existing metadata
      expect(result[0].tokenIds[0].start).toBe(1n);
      expect(result[0].tokenIds[0].end).toBe(2n);
      expect(result[0].metadata?.name).toBe('Existing Token');

      // Check the new metadata that partially overlapped with existing
      expect(result[1].tokenIds[0].start).toBe(3n);
      expect(result[1].tokenIds[0].end).toBe(7n);
      expect(result[1].metadata?.name).toBe('Updated Token');

      // Check the completely new metadata
      expect(result[2].tokenIds[0].start).toBe(8n);
      expect(result[2].tokenIds[0].end).toBe(10n);
      expect(result[2].metadata?.name).toBe('New Token');
    });

    it('should handle empty input arrays', () => {
      const result = TokenMetadataDetails.batchUpdateTokenMetadata([], []);
      expect(result).toEqual([]);
    });

    it('should handle updating with empty metadata', () => {
      const existingMetadata = [
        new TokenMetadataDetails({
          tokenIds: [{ start: 1n, end: 5n }],
          metadata: new Metadata({ name: 'Existing Token', description: 'Existing description', image: '' }),
          uri: 'https://example.com/existing',
          customData: 'existing'
        })
      ];

      const newMetadata = [
        new TokenMetadataDetails({
          tokenIds: [{ start: 3n, end: 7n }],
          metadata: undefined,
          uri: 'https://example.com/updated',
          customData: 'updated'
        })
      ];

      const result = TokenMetadataDetails.batchUpdateTokenMetadata(existingMetadata, newMetadata);

      expect(result).toHaveLength(2);
      expect(result[0].tokenIds[0].start).toBe(1n);
      expect(result[0].tokenIds[0].end).toBe(2n);
      expect(result[1].tokenIds[0].start).toBe(3n);
      expect(result[1].tokenIds[0].end).toBe(7n);
      expect(result[1].metadata).toBeUndefined();
    });

    it('should merge overlapping token ranges', () => {
      const existingMetadata = [
        new TokenMetadataDetails({
          tokenIds: [{ start: 1n, end: 5n }],
          metadata: new Metadata({ name: 'Existing Token', description: 'Existing description', image: '' }),
          uri: 'https://example.com/existing',
          customData: 'existing'
        })
      ];

      const newMetadata = [
        new TokenMetadataDetails({
          tokenIds: [
            { start: 4n, end: 6n },
            { start: 8n, end: 10n }
          ],
          metadata: new Metadata({ name: 'New Token', description: 'New description', image: '' }),
          uri: 'https://example.com/new',
          customData: 'new'
        })
      ];

      const result = TokenMetadataDetails.batchUpdateTokenMetadata(existingMetadata, newMetadata);

      expect(result).toHaveLength(2);
      expect(result[0].tokenIds[0].start).toBe(1n);
      expect(result[0].tokenIds[0].end).toBe(3n);
      expect(result[1].tokenIds[0].start).toBe(4n);
      expect(result[1].tokenIds[0].end).toBe(6n);
      expect(result[1].tokenIds[1].start).toBe(8n);
      expect(result[1].tokenIds[1].end).toBe(10n);
      expect(result[1].metadata?.name).toBe('New Token');
    });

    it('deduplicates 500 existing + 200 overlapping matching updates cleanly to 500 entries (SDK-6 regression)', () => {
      const existing: TokenMetadataDetails<bigint>[] = [];
      for (let i = 0; i < 500; i++) {
        existing.push(
          new TokenMetadataDetails<bigint>({
            tokenIds: [{ start: BigInt(i * 10 + 1), end: BigInt(i * 10 + 10) }],
            metadata: new Metadata<bigint>({
              name: `Token ${i}`,
              description: `Description ${i}`,
              image: `https://example.com/${i}.png`,
              fetchedAt: 1756500000000n
            }),
            uri: `https://example.com/${i}.json`,
            customData: ''
          })
        );
      }

      const updates: TokenMetadataDetails<bigint>[] = [];
      for (let i = 0; i < 200; i++) {
        updates.push(
          new TokenMetadataDetails<bigint>({
            tokenIds: [{ start: BigInt(i * 10 + 1), end: BigInt(i * 10 + 5) }],
            metadata: new Metadata<bigint>({
              name: `Token ${i}`,
              description: `Description ${i}`,
              image: `https://example.com/${i}.png`,
              fetchedAt: 1756500000000n
            }),
            uri: `https://example.com/${i}.json`,
            customData: ''
          })
        );
      }

      const result = TokenMetadataDetails.batchUpdateTokenMetadata(existing, updates);

      expect(result).toHaveLength(500);
      for (let i = 0; i < 500; i++) {
        expect(result[i].uri).toBe(`https://example.com/${i}.json`);
        expect(result[i].tokenIds).toHaveLength(1);
        expect(result[i].tokenIds[0].start).toBe(BigInt(i * 10 + 1));
        expect(result[i].tokenIds[0].end).toBe(BigInt(i * 10 + 10));
      }
    });

    it('keeps entries with identical metadata but different uri/customData/fetchedUri/toUploadToIpfs distinct and merges matching undefined metadata', () => {
      const existing = [
        new TokenMetadataDetails<bigint>({
          tokenIds: [{ start: 1n, end: 5n }],
          metadata: undefined,
          uri: 'https://example.com/a',
          customData: ''
        }),
        new TokenMetadataDetails<bigint>({
          tokenIds: [{ start: 6n, end: 10n }],
          metadata: undefined,
          uri: 'https://example.com/b',
          customData: ''
        })
      ];

      const updates = [
        new TokenMetadataDetails<bigint>({
          tokenIds: [{ start: 11n, end: 12n }],
          metadata: undefined,
          uri: 'https://example.com/b',
          customData: ''
        }),
        new TokenMetadataDetails<bigint>({
          tokenIds: [{ start: 13n, end: 14n }],
          metadata: undefined,
          uri: 'https://example.com/b',
          customData: 'different'
        }),
        new TokenMetadataDetails<bigint>({
          tokenIds: [],
          metadata: undefined,
          uri: 'https://example.com/empty',
          customData: ''
        })
      ];

      const result = TokenMetadataDetails.batchUpdateTokenMetadata(existing, updates);
      expect(result).toHaveLength(3);
      expect(result[0].tokenIds.map((r) => [r.start, r.end])).toEqual([[1n, 5n]]);
      expect(result[1].tokenIds.map((r) => [r.start, r.end])).toEqual([[6n, 12n]]);
      expect(result[2].customData).toBe('different');
      expect(result[2].tokenIds.map((r) => [r.start, r.end])).toEqual([[13n, 14n]]);
    });
  });
});
