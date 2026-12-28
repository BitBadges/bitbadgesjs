#!/usr/bin/env bun
/**
 * Parses every `.proto` file under `proto/` for fields tagged
 * `(gogoproto.customtype) = "..."` on a `string`-typed proto3 field and
 * emits a TypeScript module exporting a message-scoped map:
 *
 *   - CUSTOMTYPE_FIELDS_BY_MESSAGE — maps fully-qualified protobuf
 *     message `typeName` -> `{ [protoFieldName]: 'uint' | 'dec' }`.
 *       - `'uint'` → chain-side amino-JSON zero value is `"0"`
 *       - `'dec'`  → chain-side amino-JSON zero value is `"0.000000000000000000"`
 *
 * Why: bufbuild proto-es strips gogoproto annotations from generated TS,
 * so at runtime we can't tell a regular `string` field from a customtype
 * one. Scoping the mapping by message `typeName` avoids collisions
 * between identically named fields across different messages (e.g.
 * `maps.MsgSetValue.value` is a plain `string` omitted when empty, while
 * `cosmos.evm.erc20.v1.Allowance.value` is `math.Int`; `Coin.amount` is
 * `math.Int` while `DecCoin.amount` is `LegacyDec`).
 *
 * Run as a `prebuild` step. Output committed to source control so a
 * cold install (without the script) still has the generated map.
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from 'fs';
import { join, resolve } from 'path';

const PROTO_ROOT = resolve(__dirname, '..', 'proto');
const OUT_PATH = resolve(__dirname, '..', 'src', 'transactions', 'messages', 'customtype-fields.generated.ts');

// Customtype values that produce `"0"` for the zero value when amino-marshaled.
const UINT_LIKE = new Set([
  'Uint',
  'Int',
  'cosmossdk.io/math.Int',
  'cosmossdk.io/math.Uint',
  'github.com/cosmos/cosmos-sdk/types.Int',
  'github.com/cosmos/cosmos-sdk/types.Uint'
]);

// Customtype values that produce `"0.000000000000000000"` for the zero value.
const DEC_LIKE = new Set([
  'Dec',
  'LegacyDec',
  'cosmossdk.io/math.LegacyDec',
  'github.com/cosmos/cosmos-sdk/types.Dec',
  'github.com/bitbadges/bitbadgeschain/third_party/osmomath.BigDec'
]);

type CustomTypeKind = 'uint' | 'dec';

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, files);
    else if (entry.endsWith('.proto')) files.push(full);
  }
  return files;
}

/**
 * Strips `//` line comments and `/* ... *\/` block comments while preserving
 * double- and single-quoted string literals.
 */
function stripProtoComments(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += ch;
      i++;
      while (i < n) {
        const c = src[i];
        out += c;
        i++;
        if (c === '\\' && i < n) {
          out += src[i];
          i++;
        } else if (c === quote) {
          break;
        }
      }
    } else if (ch === '/' && next === '/') {
      i += 2;
      while (i < n && src[i] !== '\n') i++;
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

const CUSTOMTYPE_RE = /\(gogoproto\.customtype\)\s*=\s*"([^"]+)"/;
const FIELD_DECL_RE = /^(?:(?:repeated|optional)\s+)?string\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*\d+\s*\[([\s\S]*)\]$/;

type Scope = { kind: 'message'; name: string } | { kind: 'oneof' } | { kind: 'other' };

function currentMessageTypeName(pkg: string, stack: Scope[]): string | null {
  let hasMessage = false;
  const names: string[] = [];
  for (const scope of stack) {
    if (scope.kind === 'other') return null;
    if (scope.kind === 'message') {
      hasMessage = true;
      names.push(scope.name);
    }
  }
  if (!hasMessage) return null;
  return pkg ? `${pkg}.${names.join('.')}` : names.join('.');
}

function parseProtoFile(src: string, byMessage: Map<string, Map<string, CustomTypeKind>>): number {
  const clean = stripProtoComments(src);
  const pkgMatch = /\bpackage\s+([a-zA-Z0-9_.]+)\s*;/.exec(clean);
  const pkg = pkgMatch ? pkgMatch[1] : '';

  const stack: Scope[] = [];
  let stmt = '';
  let bracketDepth = 0;
  let inQuote: string | null = null;
  let matched = 0;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuote) {
      stmt += ch;
      if (ch === '\\' && i + 1 < clean.length) {
        stmt += clean[++i];
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inQuote = ch;
      stmt += ch;
      continue;
    }

    if (ch === '[') {
      bracketDepth++;
      stmt += ch;
      continue;
    }
    if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      stmt += ch;
      continue;
    }

    if (bracketDepth > 0) {
      stmt += ch;
      continue;
    }

    if (ch === '{') {
      const trimmed = stmt.trim();
      stmt = '';
      const msgMatch = /\bmessage\s+([a-zA-Z_][a-zA-Z0-9_]*)$/.exec(trimmed);
      const oneofMatch = /\boneof\s+[a-zA-Z_][a-zA-Z0-9_]*$/.exec(trimmed);
      if (msgMatch) {
        stack.push({ kind: 'message', name: msgMatch[1] });
      } else if (oneofMatch) {
        stack.push({ kind: 'oneof' });
      } else {
        stack.push({ kind: 'other' });
      }
      continue;
    }

    if (ch === '}') {
      stmt = '';
      stack.pop();
      continue;
    }

    if (ch === ';') {
      const trimmed = stmt.trim();
      stmt = '';
      const typeName = currentMessageTypeName(pkg, stack);
      if (!typeName) continue;
      const fm = FIELD_DECL_RE.exec(trimmed);
      if (!fm) continue;
      const fieldName = fm[1];
      const opts = fm[2];
      const ct = CUSTOMTYPE_RE.exec(opts);
      if (!ct) continue;
      const value = ct[1];
      let kind: CustomTypeKind | null = null;
      if (UINT_LIKE.has(value)) kind = 'uint';
      else if (DEC_LIKE.has(value)) kind = 'dec';
      if (!kind) continue;

      let fields = byMessage.get(typeName);
      if (!fields) {
        fields = new Map<string, CustomTypeKind>();
        byMessage.set(typeName, fields);
      }
      fields.set(fieldName, kind);
      matched++;
      continue;
    }

    stmt += ch;
  }

  return matched;
}

const byMessage = new Map<string, Map<string, CustomTypeKind>>();
let scanned = 0;
let matched = 0;

for (const path of walk(PROTO_ROOT).sort()) {
  scanned++;
  const src = readFileSync(path, 'utf8');
  matched += parseProtoFile(src, byMessage);
}

const sortedMessages = [...byMessage.keys()].sort();

const banner = `// AUTO-GENERATED by scripts/generate-customtype-fields.ts.
// DO NOT EDIT BY HAND — re-run \`bun run scripts/generate-customtype-fields.ts\`
// after adding or renaming \`(gogoproto.customtype)\` annotations in .proto sources.
//
// Source: every \`.proto\` file under \`proto/\` (BitBadges + Cosmos SDK +
// IBC), parsed per protobuf message for \`string FIELD = N [(gogoproto.customtype) = "X"]\`.
// Fields mapped to \`'uint'\` produce \`"0"\` for their zero value under Go's
// MarshalAminoJSON; fields mapped to \`'dec'\` produce \`"0.000000000000000000"\`.
// Plain \`string\` fields without a customtype annotation are omitted when empty.
`;

const messageLines = sortedMessages.map((typeName) => {
  const fields = byMessage.get(typeName)!;
  const fieldEntries = [...fields.keys()]
    .sort()
    .map((fieldName) => `    '${fieldName}': '${fields.get(fieldName)}',`)
    .join('\n');
  return `  '${typeName}': Object.freeze({\n${fieldEntries}\n  }),`;
});

const body = `${banner}
export type CustomTypeZeroKind = 'uint' | 'dec';

export const CUSTOMTYPE_FIELDS_BY_MESSAGE: Readonly<Record<string, Readonly<Record<string, CustomTypeZeroKind>>>> = Object.freeze({
${messageLines.join('\n')}
});
`;

writeFileSync(OUT_PATH, body);
console.log(`generate-customtype-fields: scanned ${scanned} .proto files, matched ${matched} customtype fields across ${sortedMessages.length} messages.`);
console.log(`  Wrote ${OUT_PATH}`);
