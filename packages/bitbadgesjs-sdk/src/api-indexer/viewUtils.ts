/**
 * Shared internal document-view lookup and deduplication helpers for
 * BitBadgesCollection and BitBadgesUserInfo.
 */

export function resolveViewDocs<D extends { _docId: string }>(ids: string[] | undefined, docs: D[] | undefined): (D | undefined)[] {
  if (!ids || ids.length === 0) return [];
  if (!docs || docs.length === 0) return ids.map(() => undefined);
  if (ids.length <= 4 && docs.length <= 16) {
    return ids.map((id) => docs.find((d) => d._docId === id));
  }
  const byId = new Map<string, D>();
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[i];
    if (!byId.has(doc._docId)) byId.set(doc._docId, doc);
  }
  return ids.map((id) => byId.get(id));
}

export function dedupeByDocId<D extends { _docId: string }>(items: D[]): D[] {
  const seen = new Set<string>();
  const result: D[] = [];
  for (const item of items) {
    if (!seen.has(item._docId)) {
      seen.add(item._docId);
      result.push(item);
    }
  }
  return result;
}
