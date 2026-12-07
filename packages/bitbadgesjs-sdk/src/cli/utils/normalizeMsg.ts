/**
 * Collection-msg normalization helpers.
 *
 * Internal tooling (templates, validate, audit, interpret, builder sessions)
 * historically speaks a single superset message type:
 * `/tokenization.MsgUniversalUpdateCollection`. The chain accepts that form
 * for legacy reasons but exposes two narrower types in its proto:
 *
 *   - `MsgCreateCollection` for new collections — no `collectionId`, no
 *     `updateXxxTimeline` flags, keeps `defaultBalances` + `invariants`.
 *   - `MsgUpdateCollection`  for edits — keeps `collectionId` + flags,
 *     rejects `defaultBalances` + `invariants` (the latter is genesis-only
 *     per the proto comment, even though the proto field still appears).
 *
 * We keep Universal as the in-memory representation everywhere internal (it's
 * a superset, so every piece of logic naturally covers both cases) and
 * normalize at the narrow set of agent/user-facing output boundaries:
 * CLI template stdout, `builder preview` upload, `getTransaction` MCP tool,
 * indexer session export. Input boundaries accept all three shapes via
 * `isCollectionMsg` / `coerceToUniversal`.
 */

export const TYPE_URL_UNIVERSAL = '/tokenization.MsgUniversalUpdateCollection';
export const TYPE_URL_CREATE = '/tokenization.MsgCreateCollection';
export const TYPE_URL_UPDATE = '/tokenization.MsgUpdateCollection';

const COLLECTION_TYPE_URLS = new Set([TYPE_URL_UNIVERSAL, TYPE_URL_CREATE, TYPE_URL_UPDATE]);

const UPDATE_FLAGS = [
  'updateValidTokenIds',
  'updateCollectionPermissions',
  'updateManager',
  'updateCollectionMetadata',
  'updateTokenMetadata',
  'updateCustomData',
  'updateCollectionApprovals',
  'updateStandards',
  'updateIsArchived'
] as const;

/** True if `msg.typeUrl` is any of the three collection create/update msgs.
 *  Trims whitespace before matching (stdin-piped JSON often has trailing
 *  newlines) and only accepts typeUrls in the `tokenization` module
 *  namespace — both proto-style (`/tokenization.MsgX`) and Amino-style
 *  (`tokenization.MsgX`) — to avoid silently rewriting foreign-module
 *  messages that happen to end with the same suffix (e.g.
 *  `/myext.MsgCreateCollection`). */
export function isCollectionMsg(msg: any): boolean {
  if (!msg || typeof msg !== 'object') return false;
  const raw = typeof msg.typeUrl === 'string' ? msg.typeUrl.trim() : '';
  if (COLLECTION_TYPE_URLS.has(raw)) return true;
  // Namespace-scoped suffix check. `endsWith('.MsgCreateCollection')`
  // alone would match any module's MsgCreateCollection; require the
  // tokenization prefix (with or without leading slash) so we don't
  // accidentally rewrite cross-module messages into the wrong type.
  const inTokenizationNs =
    raw.startsWith('/tokenization.') || raw.startsWith('tokenization.');
  if (!inTokenizationNs) return false;
  return (
    raw.endsWith('.MsgCreateCollection') ||
    raw.endsWith('.MsgUpdateCollection') ||
    raw.endsWith('.MsgUniversalUpdateCollection')
  );
}

/**
 * Given a collection msg in any of the three shapes, return a plain Universal
 * superset shape so internal logic (validate, audit, interpret, review,
 * frontend auto-apply) doesn't need to branch on typeUrl. Create → fills in
 * `collectionId = "0"` and sets every `updateXxxTimeline` flag to true
 * (matches the handler adapter pattern in the indexer). Update → just
 * rewrites the typeUrl; collectionId + flags are already there. Universal →
 * returned as-is.
 */
export function coerceToUniversal(msg: any): any {
  if (!isCollectionMsg(msg)) return msg;
  const t = (msg.typeUrl as string).trim();
  const value = { ...(msg.value || {}) };

  if (t.endsWith('.MsgCreateCollection')) {
    if (!('collectionId' in value)) value.collectionId = '0';
    for (const f of UPDATE_FLAGS) value[f] = true;
  }

  return { ...msg, typeUrl: TYPE_URL_UNIVERSAL, value };
}

/**
 * Narrow a Universal-shaped msg into either MsgCreateCollection (new
 * collection — `collectionId` absent or `"0"`) or MsgUpdateCollection. If
 * the input is already Create or Update, returned unchanged.
 *
 * Field-strip rules (locked against `proto/tokenization/tx.proto`):
 *   - Create: drops `collectionId` and every `updateXxxTimeline` flag.
 *     Keeps `defaultBalances` and `invariants` (both create-only).
 *   - Update: drops `defaultBalances` and `invariants`. Keeps
 *     `collectionId` + flags so the chain knows what to mutate.
 */
export function normalizeToCreateOrUpdate(msg: any): any {
  if (!msg || typeof msg !== 'object') return msg;
  // Same trim + namespace-scope as isCollectionMsg, so foreign modules
  // that happen to end with .MsgUniversalUpdateCollection don't get
  // rewritten into the tokenization namespace. Accept both proto-style
  // (`/tokenization.X`) and Amino-style (`tokenization.X`).
  const t = typeof msg.typeUrl === 'string' ? msg.typeUrl.trim() : '';
  const inTokenizationNs = t.startsWith('/tokenization.') || t.startsWith('tokenization.');
  if (!inTokenizationNs || !t.endsWith('.MsgUniversalUpdateCollection')) return msg;

  const value = { ...(msg.value || {}) };
  // Coerce + trim collectionId so the "is new collection" decision is
  // robust against:
  //   - undefined / null               → new
  //   - '' / '0' / '   0  ' (whitespace) → new
  //   - 0 (number)                       → new
  //   - 5 (number)                       → existing (coerce to '5' string
  //                                       so downstream proto encoders that
  //                                       expect strings don't barf)
  const rawId = value.collectionId;
  delete value.updateDefaultBalances;
  delete value.updateInvariants;
  let isNew: boolean;
  if (rawId === undefined || rawId === null) {
    isNew = true;
  } else if (typeof rawId === 'string') {
    const trimmed = rawId.trim();
    isNew = trimmed === '' || trimmed === '0';
    if (!isNew) value.collectionId = trimmed;
  } else if (typeof rawId === 'number') {
    isNew = rawId === 0;
    if (!isNew) value.collectionId = String(rawId);
  } else {
    // Unknown type — best-effort: don't normalize, leave caller to handle.
    return msg;
  }

  if (isNew) {
    delete value.collectionId;
    for (const f of UPDATE_FLAGS) delete value[f];
    return { ...msg, typeUrl: TYPE_URL_CREATE, value };
  }

  delete value.defaultBalances;
  delete value.invariants;
  for (const f of UPDATE_FLAGS) {
    if (value[f] === undefined) value[f] = true;
  }
  return { ...msg, typeUrl: TYPE_URL_UPDATE, value };
}

/** Apply `normalizeToCreateOrUpdate` to every collection msg in a tx body. */
export function normalizeTxMessages<T extends { messages?: any[] }>(tx: T): T {
  if (!tx || !Array.isArray(tx.messages)) return tx;
  return { ...tx, messages: tx.messages.map((m) => normalizeToCreateOrUpdate(m)) };
}

function isPlainObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Read a message's builder `_meta` sidecar (metadata placeholders) from
 * either location: the message level (`messages[i]._meta`, next to
 * `value` — where MCP `get_transaction` exports it) or inside the value
 * (`messages[i].value._meta` — session storage and older exports).
 * Message level wins when both are present.
 */
export function getMsgBuilderSidecar(msg: any): Record<string, any> | undefined {
  if (!isPlainObject(msg)) return undefined;
  if (isPlainObject(msg._meta)) return msg._meta;
  if (isPlainObject(msg.value) && isPlainObject(msg.value._meta)) return msg.value._meta;
  return undefined;
}

/**
 * Export boundary for MCP `get_transaction`: move each message's builder
 * `_meta` sidecar out of `messages[i].value` up to `messages[i]._meta`.
 *
 * The docs tell agents to pass the bare message (the inner `value`) to
 * `bitbadgeschaind tx tokenization …`, which parses it strictly and fails
 * with `unknown field "_meta"`. Moving (rather than dropping) the sidecar
 * keeps the metadata placeholders available to agents and to review /
 * `bb check`, which read both locations via `getMsgBuilderSidecar`.
 *
 * Non-mutating: returns a shallow-copied tx/messages only when a move
 * happens. Session storage is untouched.
 */
export function liftBuilderSidecarsToMessageLevel<T>(tx: T): T {
  if (!isPlainObject(tx) || !Array.isArray((tx as any).messages)) return tx;
  let changed = false;
  const messages = (tx as any).messages.map((msg: any) => {
    if (!isPlainObject(msg) || !isPlainObject(msg.value)) return msg;
    if (!Object.prototype.hasOwnProperty.call(msg.value, '_meta')) return msg;
    const { _meta, ...value } = msg.value;
    changed = true;
    const lifted: Record<string, any> = { ...msg, value };
    if (!isPlainObject(msg._meta)) lifted._meta = _meta;
    return lifted;
  });
  return changed ? ({ ...(tx as any), messages } as T) : tx;
}

/**
 * Frontend-bound carrier boundary (`bb preview` upload, MCP
 * `get_review_url` upload, builder handoff `#tx=` links): the bitbadges.io
 * frontend reads the builder sidecar only from
 * `messages[i].value._meta.metadataPlaceholders` and strips it from the
 * value before signing. When MCP `get_transaction` exported the sidecar at
 * the message level (`messages[i]._meta`, BB-336), fold it back into the
 * value here so the review page still resolves the AI metadata. A sidecar
 * already inside the value wins; the message-level copy is removed either
 * way. Non-mutating.
 */
export function foldBuilderSidecarsIntoValue<T>(tx: T): T {
  if (!isPlainObject(tx) || !Array.isArray((tx as any).messages)) return tx;
  let changed = false;
  const messages = (tx as any).messages.map((msg: any) => {
    if (!isPlainObject(msg) || !Object.prototype.hasOwnProperty.call(msg, '_meta')) return msg;
    changed = true;
    const { _meta, ...rest } = msg;
    if (!isPlainObject(msg.value) || !isPlainObject(_meta)) return rest;
    if (isPlainObject(msg.value._meta)) return rest;
    return { ...rest, value: { ...msg.value, _meta } };
  });
  return changed ? ({ ...(tx as any), messages } as T) : tx;
}
