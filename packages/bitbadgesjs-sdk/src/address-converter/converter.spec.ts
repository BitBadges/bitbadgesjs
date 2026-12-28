import { createHash } from 'crypto';
import { bech32 } from 'bech32';
import { convertToBitBadgesAddress, convertToCosmosAddress, convertToEthAddress, cosmosAddressFromPublicKey, isAddressValid } from './converter.js';
import { SupportedChain } from '../common/types.js';

/**
 * Compressed secp256k1 pubkey used as a stable cosmosAddressFromPublicKey vector.
 * Independent expected value is ripemd160(sha256(pubkey)) bech32-encoded, matching
 * cosmos.crypto.secp256k1.PubKey derivation (the pre-BB-332 node:crypto path).
 */
const COMPRESSED_PUBKEY_HEX = '0293a9c4c92c9a8a70d5b029c3db0d9e209d051fe1933adcdb6da1342264b2c4c3';
const PINNED_BB_ADDRESS = 'bb1tmcxv7vet974le2qelattpvm8s4ap4cdtzstn2';

function nodeCryptoAddress(compressedPubKeyHex: string, prefix: string): string {
  const sha256Hash = createHash('sha256').update(Buffer.from(compressedPubKeyHex, 'hex')).digest();
  const ripemd160Hash = createHash('ripemd160').update(sha256Hash).digest();
  return bech32.encode(prefix, bech32.toWords(ripemd160Hash));
}

describe('cosmosAddressFromPublicKey', () => {
  it('matches node crypto ripemd160(sha256(compressedPubKey)) and a pinned vector', () => {
    const expected = nodeCryptoAddress(COMPRESSED_PUBKEY_HEX, 'bb');
    expect(expected).toBe(PINNED_BB_ADDRESS);
    expect(cosmosAddressFromPublicKey(COMPRESSED_PUBKEY_HEX)).toBe(expected);
    expect(cosmosAddressFromPublicKey(`0x${COMPRESSED_PUBKEY_HEX}`)).toBe(expected);
    expect(cosmosAddressFromPublicKey(`0X${COMPRESSED_PUBKEY_HEX}`)).toBe(expected);
    expect(cosmosAddressFromPublicKey(COMPRESSED_PUBKEY_HEX, 'cosmos')).toBe(nodeCryptoAddress(COMPRESSED_PUBKEY_HEX, 'cosmos'));

    const oddPrefixKey = '03' + COMPRESSED_PUBKEY_HEX.slice(2);
    expect(cosmosAddressFromPublicKey(oddPrefixKey)).toBe(nodeCryptoAddress(oddPrefixKey, 'bb'));
  });

  it('rejects non-33-byte keys, invalid prefix bytes, and malformed hex', () => {
    expect(() => cosmosAddressFromPublicKey('')).toThrow(/33 bytes/);
    expect(() => cosmosAddressFromPublicKey('02' + '11'.repeat(31))).toThrow(/33 bytes/);
    expect(() => cosmosAddressFromPublicKey('04' + '11'.repeat(64))).toThrow(/33 bytes/);
    expect(() => cosmosAddressFromPublicKey('04' + '11'.repeat(32))).toThrow(/0x02 or 0x03/);
    expect(() => cosmosAddressFromPublicKey('00' + '11'.repeat(32))).toThrow(/0x02 or 0x03/);
    expect(() => cosmosAddressFromPublicKey('02' + 'zz'.repeat(32))).toThrow(/33 bytes/);
  });
});

describe('canonical bb1 address validation and conversion', () => {
  const valid20 = bech32.encode('bb', bech32.toWords(Buffer.alloc(20, 0x11)));
  const valid32 = bech32.encode('bb', bech32.toWords(Buffer.alloc(32, 0x22)));

  it('accepts canonical lowercase 20-byte EOA and 32-byte module/escrow bb1 addresses consistently', () => {
    for (const addr of [valid20, valid32]) {
      expect(isAddressValid(addr)).toBe(true);
      expect(isAddressValid(addr, SupportedChain.COSMOS)).toBe(true);
      expect(convertToBitBadgesAddress(addr)).toBe(addr);
    }
    // 20-byte converts to ETH; 32-byte module address does not
    expect(convertToEthAddress(valid20)).toBe('0x1111111111111111111111111111111111111111');
    expect(convertToEthAddress(valid32)).toBe('');
  });

  it('rejects uppercase bb1 addresses and non-20/32 byte payloads consistently', () => {
    const invalidInputs = [
      valid20.toUpperCase(),
      valid32.toUpperCase(),
      bech32.encode('bb', bech32.toWords(Buffer.alloc(0))),
      bech32.encode('bb', bech32.toWords(Buffer.alloc(1, 0x11))),
      bech32.encode('bb', bech32.toWords(Buffer.alloc(19, 0x11))),
      bech32.encode('bb', bech32.toWords(Buffer.alloc(21, 0x11))),
      bech32.encode('bb', bech32.toWords(Buffer.alloc(31, 0x11))),
      bech32.encode('bb', bech32.toWords(Buffer.alloc(33, 0x11)))
    ];

    for (const addr of invalidInputs) {
      expect(isAddressValid(addr)).toBe(false);
      expect(isAddressValid(addr, SupportedChain.COSMOS)).toBe(false);
      expect(convertToBitBadgesAddress(addr)).toBe('');
      expect(convertToEthAddress(addr)).toBe('');
    }
  });
});

describe('bbvaloper address validation', () => {
  const validValoper = bech32.encode('bbvaloper', bech32.toWords(Buffer.alloc(20, 0x11)));
  const wrongLengthValoper = bech32.encode('bbvaloper', bech32.toWords(Buffer.alloc(32, 0x11)));

  it('accepts a canonical lowercase 20-byte bbvaloper address', () => {
    expect(isAddressValid(validValoper)).toBe(true);
    expect(isAddressValid(validValoper, SupportedChain.COSMOS)).toBe(true);
    expect(convertToBitBadgesAddress(validValoper)).toBe(validValoper);
  });

  it('rejects arbitrary strings with bbvaloper prefix, wrong lengths, and uppercase variants', () => {
    const invalidInputs = [
      'bbvaloper',
      'bbvaloper1invalid',
      'bbvaloper:alice:bob',
      'bbvaloper!(evil)',
      validValoper.toUpperCase(),
      wrongLengthValoper
    ];
    for (const addr of invalidInputs) {
      expect(isAddressValid(addr)).toBe(false);
      expect(convertToBitBadgesAddress(addr)).toBe('');
    }
    expect(isAddressValid(validValoper, SupportedChain.ETH)).toBe(false);
  });
});

describe('convertToCosmosAddress deprecated alias', () => {
  it('aliases convertToBitBadgesAddress for EVM and bb1 addresses', () => {
    const evmAddr = '0x1111111111111111111111111111111111111111';
    expect(convertToCosmosAddress).toBe(convertToBitBadgesAddress);
    expect(convertToCosmosAddress(evmAddr)).toBe(convertToBitBadgesAddress(evmAddr));
    expect(convertToCosmosAddress(PINNED_BB_ADDRESS)).toBe(PINNED_BB_ADDRESS);
    expect(convertToCosmosAddress('invalid')).toBe('');
  });
});
