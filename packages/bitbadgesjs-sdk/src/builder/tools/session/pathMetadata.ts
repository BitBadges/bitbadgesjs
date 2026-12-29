/**
 * Shared internal helper for stripping off-chain metadata (`image`, `name`,
 * `description`) from on-chain `PathMetadata` objects and routing it into the
 * session's `metadataPlaceholders` sidecar. Used by `addAliasPath` and
 * `addCosmosWrapperPath`.
 */

interface PathMetadataLike {
  metadata?: Record<string, any>;
  denomUnits?: Array<Record<string, any>>;
}

interface OffChainMetadataFields {
  pathName?: string;
  pathDescription?: string;
  pathImage?: string;
  denomUnitName?: string;
  denomUnitDescription?: string;
  denomUnitImage?: string;
}

export interface NormalizedPathMetadata {
  pathUri: string;
  defaultUnitUri?: string;
  legacyPathImage?: string;
  legacyPathName?: string;
  legacyPathDescription?: string;
  legacyUnitImage?: string;
  legacyUnitName?: string;
  legacyUnitDescription?: string;
}

export function sanitizePathAndUnitMetadata(
  pathObj: PathMetadataLike,
  prefix: 'METADATA_ALIAS' | 'METADATA_WRAPPER',
  denom: string
): NormalizedPathMetadata {
  let legacyPathImage: string | undefined;
  let legacyPathName: string | undefined;
  let legacyPathDescription: string | undefined;
  if (pathObj.metadata) {
    const { image, name, description, ...cleanPathMetadata } = pathObj.metadata;
    legacyPathImage = typeof image === 'string' ? image : undefined;
    legacyPathName = typeof name === 'string' ? name : undefined;
    legacyPathDescription = typeof description === 'string' ? description : undefined;
    pathObj.metadata = {
      uri: cleanPathMetadata.uri || `ipfs://${prefix}_${denom}`,
      customData: cleanPathMetadata.customData || ''
    };
  } else {
    pathObj.metadata = { uri: `ipfs://${prefix}_${denom}`, customData: '' };
  }
  const pathUri = pathObj.metadata.uri as string;

  let defaultUnitUri: string | undefined;
  let legacyUnitImage: string | undefined;
  let legacyUnitName: string | undefined;
  let legacyUnitDescription: string | undefined;
  if (pathObj.denomUnits && Array.isArray(pathObj.denomUnits)) {
    pathObj.denomUnits = pathObj.denomUnits.map((unit: any, idx: number) => {
      if (!unit.metadata || typeof unit.metadata !== 'object') {
        unit.metadata = { uri: `ipfs://${prefix}_${denom}_UNIT_${idx}`, customData: '' };
      } else {
        const { image, name, description, ...cleanUnitMetadata } = unit.metadata;
        if (unit.isDefaultDisplay || idx === 0) {
          if (typeof image === 'string') legacyUnitImage = image;
          if (typeof name === 'string') legacyUnitName = name;
          if (typeof description === 'string') legacyUnitDescription = description;
        }
        unit.metadata = {
          uri: cleanUnitMetadata.uri || `ipfs://${prefix}_${denom}_UNIT_${idx}`,
          customData: cleanUnitMetadata.customData || ''
        };
      }
      if ((unit.isDefaultDisplay || idx === 0) && !defaultUnitUri) {
        defaultUnitUri = unit.metadata.uri;
      }
      return unit;
    });
  }

  return {
    pathUri,
    defaultUnitUri,
    legacyPathImage,
    legacyPathName,
    legacyPathDescription,
    legacyUnitImage,
    legacyUnitName,
    legacyUnitDescription
  };
}

export function applyPathMetadataPlaceholders(
  placeholders: Record<string, { name: string; description: string; image: string }>,
  normalized: NormalizedPathMetadata,
  input: OffChainMetadataFields,
  denom: string,
  pathKindLabel: 'alias path' | 'wrapper path'
): void {
  const pathName = input.pathName ?? normalized.legacyPathName;
  const pathDescription = input.pathDescription ?? normalized.legacyPathDescription;
  const pathImage = input.pathImage ?? normalized.legacyPathImage;
  if (pathName || pathDescription || pathImage) {
    const { pathUri } = normalized;
    placeholders[pathUri] = {
      name: pathName || placeholders[pathUri]?.name || `${denom} ${pathKindLabel}`,
      description: pathDescription || placeholders[pathUri]?.description || '',
      image: pathImage || placeholders[pathUri]?.image || ''
    };
  }

  const unitName = input.denomUnitName ?? normalized.legacyUnitName;
  const unitDescription = input.denomUnitDescription ?? normalized.legacyUnitDescription;
  const unitImage = input.denomUnitImage ?? normalized.legacyUnitImage;
  if (normalized.defaultUnitUri && (unitName || unitDescription || unitImage)) {
    const uri = normalized.defaultUnitUri;
    placeholders[uri] = {
      name: unitName || placeholders[uri]?.name || `${denom} default unit`,
      description: unitDescription || placeholders[uri]?.description || '',
      image: unitImage || placeholders[uri]?.image || ''
    };
  }
}
