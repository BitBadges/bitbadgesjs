import { SupportedChain } from '@/common/types.js';
import { bech32 } from 'bech32';
import { getAddress, getBytes, ripemd160, sha256 } from 'ethers';

const HEX_40_REGEX = /^[0-9a-fA-F]{40}$/;

function hexTo20Bytes(hexBody: string): Uint8Array {
  const bytes = new Uint8Array(20);
  for (let i = 0; i < 20; i++) {
    bytes[i] = parseInt(hexBody.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytes20ToLowerHex(bytes: ArrayLike<number>): string {
  let out = '0x';
  for (let i = 0; i < 20; i++) {
    const b = bytes[i];
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}

/**
 * Validates an EVM hex address (optional 0x/0X prefix, 40 hex chars, EIP-55 checksum enforced when mixed-case)
 * without throw-driven control flow. Returns the 40-char hex body if valid, or null otherwise.
 */
function parseValidHexAddress(address: string): string | null {
  if (typeof address !== 'string') return null;
  let body: string;
  if (address.length === 42) {
    const c0 = address.charCodeAt(0);
    const c1 = address.charCodeAt(1);
    if (c0 !== 48 || (c1 !== 120 && c1 !== 88)) return null; // '0x' or '0X'
    body = address.slice(2);
  } else if (address.length === 40) {
    body = address;
  } else {
    return null;
  }

  if (!HEX_40_REGEX.test(body)) return null;

  const lower = body.toLowerCase();
  if (body === lower || body === body.toUpperCase()) {
    return body;
  }

  // Mixed case: enforce EIP-55 checksum via ethers.getAddress (never throws on valid lowercase hex)
  return getAddress('0x' + lower).slice(2) === body ? body : null;
}

/**
 * Validates a canonical lowercase BitBadges account bech32 address (20-byte EOA or 32-byte module/escrow).
 * 20 bytes -> 32 5-bit words (length 41); 32 bytes -> 52 5-bit words with 4 zero trailing bits (length 61).
 */
function isValidBitBadgesAccountAddress(address: string): boolean {
  const len = address.length;
  if (len !== 41 && len !== 61) return false;
  if (!address.startsWith('bb1') || address !== address.toLowerCase()) return false;
  const decoded = bech32.decodeUnsafe(address);
  if (!decoded || decoded.prefix !== 'bb') return false;
  const words = decoded.words;
  return words.length === 32 || (words.length === 52 && (words[51] & 0x0f) === 0);
}

/**
 * Validates a canonical lowercase 20-byte BitBadges validator operator bech32 address (`bbvaloper1...`).
 * 20 bytes -> 32 5-bit words -> 9 ('bbvaloper') + 1 ('1') + 32 + 6 = 48 chars.
 */
function isValidValidatorOperatorAddress(address: string): boolean {
  if (address.length !== 48 || !address.startsWith('bbvaloper1') || address !== address.toLowerCase()) {
    return false;
  }
  const decoded = bech32.decodeUnsafe(address);
  return !!decoded && decoded.prefix === 'bbvaloper' && decoded.words.length === 32;
}

/**
 * Decodes a canonical lowercase 20-byte `bb1...` address and returns its EIP-55 checksummed `0x...` address,
 * or empty string if invalid or non-20-byte (e.g. 32-byte module/escrow address).
 */
function bitbadgesToEthSafe(bitbadgesAddress: string): string {
  if (bitbadgesAddress.length !== 41 || !bitbadgesAddress.startsWith('bb1') || bitbadgesAddress !== bitbadgesAddress.toLowerCase()) {
    return '';
  }
  const decoded = bech32.decodeUnsafe(bitbadgesAddress);
  if (!decoded || decoded.prefix !== 'bb' || decoded.words.length !== 32) {
    return '';
  }
  const bytes = bech32.fromWords(decoded.words);
  if (bytes.length !== 20) {
    return '';
  }
  return getAddress(bytes20ToLowerHex(bytes));
}

/**
 * Derives a bech32 address from a compressed secp256k1 public key using standard Cosmos
 * address derivation: ripemd160(sha256(compressedPubKey)).
 *
 * This is the correct derivation for chains using cosmos.crypto.secp256k1.PubKey.
 * For EVM-derived addresses, use convertToBitBadgesAddress with an EVM hex address instead.
 *
 * @param compressedPubKeyHex - The compressed public key as a hex string (33 bytes / 66 hex chars, optional 0x prefix)
 * @param prefix - The bech32 prefix (default: 'bb')
 * @returns The bech32-encoded address
 *
 * @category Address Utils
 */
export function cosmosAddressFromPublicKey(compressedPubKeyHex: string, prefix = 'bb'): string {
  if (typeof compressedPubKeyHex !== 'string') {
    throw new Error('Invalid compressed secp256k1 public key: expected a hex string');
  }
  const normalizedHex =
    compressedPubKeyHex.startsWith('0x') || compressedPubKeyHex.startsWith('0X')
      ? compressedPubKeyHex.slice(2)
      : compressedPubKeyHex;
  if (!/^[0-9a-fA-F]{66}$/.test(normalizedHex)) {
    throw new Error('Invalid compressed secp256k1 public key: expected 33 bytes (66 hex characters)');
  }
  const prefixByte = normalizedHex.slice(0, 2).toLowerCase();
  if (prefixByte !== '02' && prefixByte !== '03') {
    throw new Error('Invalid compressed secp256k1 public key: expected 0x02 or 0x03 prefix byte');
  }

  // Named ethers hashes (BB-58/BB-59): no node:crypto polyfill, no `ethers` namespace import.
  // `require('crypto')` is undefined in the ESM build and throws in type:module consumers.
  const pubKeyBytes = getBytes(`0x${normalizedHex}`);
  const words = bech32.toWords(getBytes(ripemd160(sha256(pubKeyBytes))));
  return bech32.encode(prefix, words);
}

/**
 * Converts an address from any supported chain to a bech32 formatted address prefixed with `bb`.
 * If we are unable to convert the address, we return an empty string ('').
 *
 * @category Address Utils
 */
export function convertToBitBadgesAddress(address: string) {
  if (typeof address !== 'string' || !address) {
    return '';
  }

  // Fast prefix dispatch (zero throw-driven control flow)
  const c0 = address.charCodeAt(0);
  if (c0 === 98) {
    // 'b': bb1... or bbvaloper1...
    if (address.startsWith('bb1')) {
      return isValidBitBadgesAccountAddress(address) ? address : '';
    }
    if (address.startsWith('bbvaloper')) {
      return isValidValidatorOperatorAddress(address) ? address : '';
    }
  }

  const hexBody = parseValidHexAddress(address);
  if (hexBody !== null) {
    return bech32.encode('bb', bech32.toWords(hexTo20Bytes(hexBody)));
  }

  return '';
}

/**
 * @deprecated Use {@link convertToBitBadgesAddress} instead.
 *
 * Backwards-compatibility alias for {@link convertToBitBadgesAddress}.
 * Converts an address from any supported chain to a bech32 `bb1...` BitBadges address.
 *
 * @category Address Utils
 */
export const convertToCosmosAddress = convertToBitBadgesAddress;

/**
 * @category Address Utils
 */
export function getConvertFunctionFromPrefix(prefix: string, withAliasSupport = true) {
  return (address: string) => {
    if (withAliasSupport && ['Mint', 'All', 'Total'].includes(address)) {
      return address;
    }

    if (prefix === 'bb') {
      return convertToBitBadgesAddress(address);
    }

    throw new Error(`Unsupported prefix: ${prefix}`);
  };
}

/**
 * Converts an address from a supported chain to a BitBadges address. Throws when cannot convert.
 *
 * @category Address Utils
 */
export function mustConvertToBitBadgesAddress(address: string) {
  const bech32Address = convertToBitBadgesAddress(address);
  if (!bech32Address) throw new Error('Could not convert. Please make sure inputted address is well-formed');

  return bech32Address;
}

/**
 * Converts an address from a supported chain to a Ethereum address. Throws when cannot convert.
 *
 * @category Address Utils
 */
export function mustConvertToEthAddress(address: string) {
  const bech32Address = convertToEthAddress(address);
  if (!bech32Address) throw new Error('Could not convert. Please make sure inputted address is well-formed');

  return bech32Address;
}

/**
 * Converts an address from a supported chain to an Ethereum address
 * If we are unable to convert the address, we return an empty string
 *
 * @category Address Utils
 */
export function convertToEthAddress(address: string) {
  if (typeof address !== 'string' || !address) {
    return '';
  }

  if (address.startsWith('bb1')) {
    return bitbadgesToEthSafe(address);
  }

  const hexBody = parseValidHexAddress(address);
  if (hexBody !== null) {
    return getAddress('0x' + hexBody.toLowerCase());
  }

  return '';
}

/**
 * Goes through the list of supported chains and returns the chain that the address belongs to.
 *
 * @category Address Utils
 */
export function getChainForAddress(address: string) {
  const addr: string = address;
  if (addr.startsWith('0x')) {
    return SupportedChain.ETH;
  } else if (addr.startsWith('bb')) {
    return SupportedChain.COSMOS;
  }

  return SupportedChain.UNKNOWN;
}

/**
 * Gets an abbreviated display address
 *
 * @category Address Utils
 */
export function getAbbreviatedAddress(address: string) {
  const isMintAddress = address === 'Mint';
  if (isMintAddress) return 'Mint';
  if (address.length == 0) return '...';
  if (address.length < 13) return address;

  return address.substring(0, 10) + '...' + address.substring(address.length - 4, address.length);
}

/**
 * Checks if an address is validly formatted. If a chain is not provided, we will try to determine the chain from the address.
 *
 * @category Address Utils
 *
 * @example
 * ```ts
 * const valid = isAddressValid('bb1xv9tklw7a7g3ll4ht2cjm6y22p2w7pk8j3w4h6');
 * console.log(valid);
 * ```
 */
export function isAddressValid(address: string, chain?: SupportedChain) {
  let isValidAddress = true;

  if (chain == undefined || chain == SupportedChain.UNKNOWN) {
    chain = getChainForAddress(address);
  }

  switch (chain) {
    case SupportedChain.ETH:
    case SupportedChain.UNKNOWN:
      isValidAddress = parseValidHexAddress(address) !== null;
      break;
    case SupportedChain.COSMOS:
      isValidAddress = isValidBitBadgesAccountAddress(address);
      break;
    default:
      break;
  }

  if (address === 'Mint') {
    isValidAddress = true;
  } else if (address.startsWith('bbvaloper')) {
    isValidAddress = chain === SupportedChain.COSMOS && isValidValidatorOperatorAddress(address);
  }

  return isValidAddress;
}
