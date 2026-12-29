import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extract the calling module's file path from a stack trace by matching its
 * relative subpath (e.g. `builder/resources/registry`). Works across Node ESM,
 * Node CJS, Bun, and Jest without using `import.meta.url` (which breaks CJS tsc
 * builds) or bare `require(` (which breaks `check-package-imports.ts` on ESM).
 */
function findModuleFileFromStack(subpathNoExt: string): string | undefined {
  const stack = new Error().stack;
  if (!stack) return undefined;
  const normalized = subpathNoExt.replace(/\\/g, '/').replace(/\.(?:[cm]?js|ts)$/, '');
  const pathPattern = normalized.split('/').map(escapeRegExp).join('[/\\\\]');
  const re = new RegExp(`((?:file://)?[^\\s()]*?${pathPattern}\\.(?:[cm]?js|ts))`, 'i');
  for (const line of stack.split('\n')) {
    const match = line.match(re);
    if (!match) continue;
    const raw = match[1];
    try {
      return raw.startsWith('file://') ? fileURLToPath(raw) : raw;
    } catch {
      return raw;
    }
  }
  return undefined;
}

const requireCache = new Map<string, NodeJS.Require>();

function getCjsRequireFor(subpathNoExt: string, dirnameHint?: string): NodeJS.Require {
  const cacheKey = `${subpathNoExt}|${dirnameHint ?? ''}`;
  const cached = requireCache.get(cacheKey);
  if (cached) return cached;

  let anchor: string | undefined;
  if (dirnameHint) {
    anchor = join(dirnameHint, '__lazy_anchor__.cjs');
  } else {
    const fromStack = findModuleFileFromStack(subpathNoExt);
    if (fromStack) {
      // In ESM builds (`dist/esm/...`), redirect `createRequire` to the paired
      // `dist/cjs/...` tree so synchronous loading works across all Node 18+
      // versions without requiring Node's experimental require(esm) flag.
      const esmSeg = `${sep}dist${sep}esm${sep}`;
      const cjsSeg = `${sep}dist${sep}cjs${sep}`;
      anchor = fromStack.includes(esmSeg)
        ? fromStack.replace(esmSeg, cjsSeg)
        : fromStack.includes('/dist/esm/')
          ? fromStack.replace('/dist/esm/', '/dist/cjs/')
          : fromStack;
    }
  }

  if (!anchor) {
    const relJs = `${subpathNoExt.replace(/\.(?:[cm]?js|ts)$/, '')}.js`;
    const candidates = [
      join(process.cwd(), 'dist', 'cjs', relJs),
      join(process.cwd(), 'packages', 'bitbadgesjs-sdk', 'dist', 'cjs', relJs),
      join(process.cwd(), 'src', `${subpathNoExt.replace(/\.(?:[cm]?js|ts)$/, '')}.ts`)
    ];
    anchor = candidates.find((p) => existsSync(p)) ?? candidates[0];
  }

  const req = createRequire(anchor);
  requireCache.set(cacheKey, req);
  return req;
}

/**
 * Synchronously load a sibling or relative module on demand across CJS, ESM,
 * Bun, and Jest/ts-jest without bare `require(` in ESM output.
 */
export function loadSyncModule<T = any>(
  subpathNoExt: string,
  specifier: string,
  cjsRequire?: (id: string) => unknown,
  dirnameHint?: string
): T {
  if (typeof cjsRequire === 'function') {
    return cjsRequire(specifier) as T;
  }
  const loader = getCjsRequireFor(subpathNoExt, dirnameHint);
  return loader(specifier) as T;
}

/**
 * Synchronously read and parse a JSON file adjacent to the calling module
 * across CJS, ESM, Bun, and Jest.
 */
export function readSiblingJsonSync<T = any>(
  subpathNoExt: string,
  filename: string,
  dirnameHint?: string
): T {
  const candidates: string[] = [];
  if (dirnameHint) {
    candidates.push(join(dirnameHint, filename));
  }
  const fromStack = findModuleFileFromStack(subpathNoExt);
  if (fromStack) {
    candidates.push(join(dirname(fromStack), filename));
  }
  const parentRel = dirname(subpathNoExt);
  candidates.push(
    join(process.cwd(), 'src', parentRel, filename),
    join(process.cwd(), 'dist', 'cjs', parentRel, filename),
    join(process.cwd(), 'packages', 'bitbadgesjs-sdk', 'src', parentRel, filename),
    join(process.cwd(), 'packages', 'bitbadgesjs-sdk', 'dist', 'cjs', parentRel, filename)
  );

  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      return JSON.parse(readFileSync(filePath, 'utf8')) as T;
    }
  }
  throw new Error(`Could not locate sibling JSON asset "${filename}" for ${subpathNoExt}`);
}
