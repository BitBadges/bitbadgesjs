import { Command } from 'commander';
import { addNetworkOptions, requiresApiKeyForNetwork } from '../utils/io.js';
import { emit, emitError, addOutputOptions, BBErrorCode } from '../utils/envelope.js';
import { classifyAuthFailure, classifyQuotaFailure, isInvalidApiKeyError } from '../utils/api-client.js';

/**
 * Plain-English explanation of a transaction body or a collection.
 * Auto-detects which shape was passed: a tx with messages[] (or a single
 * Msg) goes through interpretTransaction(); a raw collection goes through
 * interpretCollection(). Numeric input is treated as a collection id and
 * fetched from the API.
 */
export const explainCommand = addOutputOptions(
  addNetworkOptions(
    new Command('explain')
      .description('Explain a transaction or collection in plain English. Input: JSON file, inline JSON, numeric collection ID, or - for stdin.')
      .argument('<input>', 'Tx / collection JSON file path, inline JSON, numeric collection id, or "-" for stdin')
  )
).action(
  async (
    input: string,
    opts: {
      network?: 'mainnet' | 'local' | 'testnet';
      mainnet?: boolean;
      testnet?: boolean;
      local?: boolean;
      url?: string;
      apiKey?: string;
      outputFile?: string;
      condensed?: boolean;
    }
  ) => {
    const { readJsonInput, getApiUrl, getApiKeyForNetwork, resolveEffectiveNetwork } = await import('../utils/io.js');
    let data: any;
    let fetchedCollection = false;

    // Numeric input: try to fetch a collection by id from the indexer.
    if (/^\d+$/.test(input)) {
      const baseUrl = getApiUrl(opts);
      const network = resolveEffectiveNetwork(opts, baseUrl);
      const apiKey = getApiKeyForNetwork(opts) || '';
      if (!apiKey && requiresApiKeyForNetwork(opts, baseUrl)) {
        emitError(
          new Error(
            `No API key configured for ${network} (${baseUrl}). ` +
              `Fetching collection ${input} requires a BitBadges API key.`
          ),
          {
            code: BBErrorCode.MISSING_API_KEY,
            hint: 'Set BITBADGES_API_KEY, pass --api-key <key>, or run `bb settings set apiKey <key>`. You can also pass collection JSON directly instead of a numeric id.',
            condensed: opts.condensed,
            exitCode: 2
          }
        );
      }
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/api/v0/collection/${input}`, {
          headers: apiKey ? { 'x-api-key': apiKey } : {}
        });
      } catch (err: any) {
        emitError(
          new Error(`Could not reach ${baseUrl}/api/v0/collection/${input}: ${err?.message || err}.`),
          {
            code: BBErrorCode.NETWORK_ERROR,
            hint: 'Check that the network is reachable, or pass the collection JSON directly.',
            condensed: opts.condensed,
            exitCode: 2
          }
        );
      }
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          // A key that was sent and rejected needs a different fix than no key at all (BB-423, BB-580).
          const body = await response.text().catch(() => '');
          const rejected = Boolean(apiKey) && isInvalidApiKeyError(body);
          emitError(
            new Error(
              `Could not fetch collection ${input} from ${baseUrl} — HTTP ${response.status} (${rejected ? 'API key rejected' : 'missing or invalid API key'}).`
            ),
            {
              code: rejected ? BBErrorCode.INVALID_API_KEY : BBErrorCode.MISSING_API_KEY,
              hint: rejected
                ? `${classifyAuthFailure(body, false, { baseUrl, network }).hint} You can also pass collection JSON directly instead of a numeric id.`
                : network === 'testnet'
                  ? 'Set BITBADGES_API_KEY_TESTNET, pass --api-key <key>, or run `bb settings set apiKeyTestnet <key>`. You can also pass collection JSON directly instead of a numeric id.'
                  : 'Set BITBADGES_API_KEY, pass --api-key <key>, or run `bb settings set apiKey <key>`. You can also pass collection JSON directly instead of a numeric id.',
              condensed: opts.condensed,
              exitCode: 2
            }
          );
        }
        if (response.status === 429 || response.status === 402) {
          const quota = classifyQuotaFailure(response.status, response.headers.get('retry-after'));
          emitError(new Error(`Could not fetch collection ${input} from ${baseUrl} — HTTP ${response.status}.`), {
            code: quota.code,
            hint: quota.hint,
            condensed: opts.condensed,
            exitCode: 2
          });
        }
        emitError(
          new Error(`Could not fetch collection ${input} from ${baseUrl} — HTTP ${response.status}.`),
          {
            code: response.status === 404 ? 'not_found' : 'fetch_failed',
            hint: 'Try passing the collection JSON directly (file or inline) instead of a numeric id.',
            condensed: opts.condensed,
            exitCode: 2
          }
        );
      }
      try {
        data = await response.json();
      } catch (err: any) {
        emitError(
          new Error(`Invalid JSON response from ${baseUrl}/api/v0/collection/${input}: ${err?.message || err}.`),
          {
            code: 'fetch_failed',
            condensed: opts.condensed,
            exitCode: 2
          }
        );
      }
      fetchedCollection = true;
    } else {
      try {
        data = readJsonInput(input);
        while (data && typeof data === 'object' && 'ok' in data) {
          if (data.ok !== true || data.error || !data.data || typeof data.data !== 'object' || Array.isArray(data.data)) {
            throw new Error('Expected a successful CLI envelope with object data and no error');
          }
          data = data.data;
        }
      } catch (err: any) {
        // See check.ts: strip readJsonInput's own "Accepts:" hint before adding ours.
        const detail = String(err?.message || err).replace(/\s*Accepts:[\s\S]*$/, '').replace(/\.+$/, '');
        const reason = detail.startsWith('Failed to parse') ? detail : `Failed to parse input JSON: ${detail}`;
        emitError(
          new Error(`${reason}. Accepts: file path, @file.json, inline JSON, numeric collection id, or - for stdin.`),
          {
            code: BBErrorCode.INVALID_INPUT,
            condensed: opts.condensed,
            exitCode: 2
          }
        );
      }
    }

    // The indexer's GET /collection/{id} answers `{ collection: {...doc} }`,
    // and `bb api tokens get-collection` emits the same wrapper as envelope
    // data. Unwrap it so numeric ids and piped API results reach
    // interpretCollection as the bare collection document (BB-422).
    if (
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      data.collection &&
      typeof data.collection === 'object' &&
      !Array.isArray(data.collection) &&
      data.collectionId === undefined &&
      !data.typeUrl &&
      !Array.isArray(data.messages)
    ) {
      data = data.collection;
    }

    // Auto-detect shape:
    //   1. Single Msg  — `{ typeUrl, value: {...} }`                   → .value
    //   2. Tx wrapper  — `{ messages: [{ typeUrl, value }, ...] }`     → first collection msg's value
    //   3. Raw collection — no typeUrl, no messages, no value          → interpretCollection
    let text: string;
    let kind: 'collection' | 'tx' | 'msg';
    let messages: Array<{ typeUrl: string; summary: string }> = [];

    const { isCollectionMsg } = await import('../utils/normalizeMsg.js');
    const hasMessages = Array.isArray(data?.messages);
    const firstCollectionMsg = hasMessages ? data.messages.find((m: any) => isCollectionMsg(m)) : null;

    try {
      if (hasMessages || data?.typeUrl) {
        const entries = hasMessages ? data.messages : [data];
        if (entries.length === 0 || entries.some((m: any) => !isCollectionMsg(m) || !m.value || typeof m.value !== 'object' || Array.isArray(m.value))) {
          throw new Error('Unsupported transaction messages: explain currently supports collection create/update messages');
        }
      }
      if (
        fetchedCollection ||
        (data && typeof data === 'object' && !data.typeUrl && !hasMessages && !data.value)
      ) {
        const { interpretCollection } = await import('../../api-indexer/interpret.js');
        text = interpretCollection(data);
        kind = 'collection';
      } else {
        const { interpretTransaction } = await import('../../core/interpret-transaction.js');
        const explainMessage = (msg: any): string => {
          const value = msg?.value ?? msg;
          const typeUrl = String(msg?.typeUrl ?? '').trim();
          const id = String(value.collectionId ?? '0').trim();
          const isUpdate = typeUrl.endsWith('.MsgUpdateCollection') ||
            (typeUrl.endsWith('.MsgUniversalUpdateCollection') && id !== '' && id !== '0');
          const flags = Object.keys(value).filter((key) => key.startsWith('update') && value[key] === true);
          return interpretTransaction(value, isUpdate, flags);
        };
        text = explainMessage(firstCollectionMsg ?? data);
        // Populate the per-message array so JSON callers can branch on shape.
        // Each entry's `summary` is the same prose interpretation run against
        // that single message's value — agents that want a per-msg breakdown
        // get one without us baking a structured-findings extractor.
        if (hasMessages) {
          kind = 'tx';
          for (const m of data.messages) {
            const typeUrl = String(m?.typeUrl ?? '');
            let summary = '';
            try {
              summary = explainMessage(m);
            } catch {
              summary = '(could not interpret message)';
            }
            messages.push({ typeUrl, summary });
          }
        } else if (data?.typeUrl && data?.value) {
          kind = 'msg';
          messages.push({ typeUrl: String(data.typeUrl), summary: text });
        } else {
          kind = 'tx';
        }
      }
    } catch (err: any) {
      emitError(new Error(`Could not interpret input: ${err?.message || err}.`), {
        code: BBErrorCode.INVALID_INPUT,
        hint:
          'Pass a full transaction (with messages[]), a single Msg ({typeUrl, value}), ' +
          'a complete on-chain collection document (returned by query_collection), or a numeric collection id.',
        condensed: opts.condensed,
        exitCode: 2
      });
    }

    emit({ kind, messages, fullText: text }, opts);
  }
);
