import { SupportedChain } from '@/common/types.js';
import { bech32 } from 'bech32';
import { isValidChecksumAddress, stripHexPrefix, toChecksumAddress } from 'crypto-addr-codec';
import { getBytes, ripemd160, sha256 } from 'ethers';
import { isAddress } from 'web3-validator';

const VALID_ACCOUNT_PAYLOAD_LENGTHS = new Set([20, 32]);

function makeBech32Decoder(currentPrefix: string, allowedByteLengths: ReadonlySet<number> = VALID_ACCOUNT_PAYLOAD_LENGTHS) {
  return (data: string) => {
    if (typeof data !== 'string' || data !== data.toLowerCase()) {
      throw Error('Unrecognised address format');
    }
    const { prefix, words } = bech32.decode(data);
    if (prefix !== currentPrefix) {
      throw Error('Unrecognised address format');
    }
    const bytes = Buffer.from(bech32.fromWords(words));
    if (!allowedByteLengths.has(bytes.length)) {
      throw Error('Invalid address length');
    }
    if (bech32.encode(currentPrefix, bech32.toWords(bytes)) !== data) {
      throw Error('Non-canonical bech32 address');
    }
    return bytes;
  };
}

function makeBech32Encoder(prefix: string) {
  return (data: Buffer) => {
    const words = bech32.toWords(data);
    const encodedAddress = bech32.encode(prefix, words);
    return encodedAddress;
  };
}

const bech32Chain = (name: string, prefix: string) => ({
  decoder: makeBech32Decoder(prefix),
  encoder: makeBech32Encoder(prefix),
  name
});

const BITBADGES = bech32Chain('BITBADGES', 'bb');

function isValidValidatorOperatorAddress(address: string): boolean {
  if (!address.startsWith('bbvaloper1') || address !== address.toLowerCase()) {
    return false;
  }
  try {
    const { prefix, words } = bech32.decode(address);
    if (prefix !== 'bbvaloper') {
      return false;
    }
    const bytes = Buffer.from(bech32.fromWords(words));
    if (bytes.length !== 20) {
      return false;
    }
    return bech32.encode('bbvaloper', bech32.toWords(bytes)) === address;
  } catch {
    return false;
  }
}

function makeChecksummedHexDecoder(chainId?: number) {
  return (data: string) => {
    const stripped = stripHexPrefix(data);
    if (!isValidChecksumAddress(data, chainId || null) && stripped !== stripped.toLowerCase() && stripped !== stripped.toUpperCase()) {
      throw Error('Invalid address checksum');
    }
    return Buffer.from(stripHexPrefix(data), 'hex');
  };
}

function makeChecksummedHexEncoder(chainId?: number) {
  return (data: Buffer) => toChecksumAddress(data.toString('hex'), chainId || null);
}

const hexChecksumChain = (name: string, chainId?: number) => ({
  decoder: makeChecksummedHexDecoder(chainId),
  encoder: makeChecksummedHexEncoder(chainId),
  name
});

const ETH = hexChecksumChain('ETH');

const ethToBitBadges = (ethAddress: string) => {
  const data = ETH.decoder(ethAddress);
  return BITBADGES.encoder(data);
};

const bitbadgesToEth = (bitbadgesAddress: string) => {
  const data = BITBADGES.decoder(bitbadgesAddress);
  if (data.length !== 20) {
    throw Error('Ethereum addresses must be 20 bytes');
  }
  return ETH.encoder(data);
};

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

  if (address.startsWith('bbvaloper')) {
    return isValidValidatorOperatorAddress(address) ? address : '';
  }

  if (address.startsWith('bb1')) {
    try {
      BITBADGES.decoder(address);
      return address;
    } catch {
      return '';
    }
  }

  if (isAddress(address, true)) {
    try {
      return ethToBitBadges(address);
    } catch {
      return '';
    }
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
  try {
    return bitbadgesToEth(convertToBitBadgesAddress(address));
  } catch {
    return '';
  }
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
      isValidAddress = isAddress(address);
      break;
    case SupportedChain.COSMOS:
      try {
        BITBADGES.decoder(address);
        isValidAddress = true;
      } catch {
        isValidAddress = false;
      }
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
