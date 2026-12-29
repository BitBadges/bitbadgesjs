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
 *
 * Matches `file://` URLs separately from delimiter-bounded absolute paths so
 * macOS/Windows paths containing spaces (e.g. `/Users/Jane Doe/...` or
 * `C:\Program Files\...`) are never truncated.
 */
export function findModuleFileFromStack(subpathNoExt: string, stackOverride?: string): string | undefined {
  const stack = stackOverride ?? new Error().stack;
  if (!stack) return undefined;
  const normalized = subpathNoExt.replace(/\\/g, '/').replace(/\.(?:[cm]?js|ts)$/, '');
  const pathPattern = normalized.split('/').map(escapeRegExp).join('[/\\\\]');

  // 1. `file://` URLs (ESM stack frames on Node/Bun — spaces may be percent-encoded or raw)
  const fileUrlRe = new RegExp(`(file://[^\\r\\n()]*?${pathPattern}\\.(?:[cm]?js|ts))(?::\\d+:\\d+)?`, 'i');
  // 2. Delimiter-bounded absolute POSIX (`/foo/bar`) or Windows (`C:\foo\bar`) paths
  const absPathRe = new RegExp(
    `(?:^|\\(|@|\\bat\\s+)((?:[a-zA-Z]:[/\\\\]|/)[^\\r\\n()]*?${pathPattern}\\.(?:[cm]?js|ts))`,
    'i'
  );

  for (const line of stack.split('\n')) {
    const urlMatch = line.match(fileUrlRe);
    if (urlMatch) {
      const rawUrl = urlMatch[1];
      try {
        const decoded = fileURLToPath(rawUrl.replace(/ /g, '%20'));
        return /^\/[a-zA-Z]:[/\\]/.test(decoded) ? decoded.slice(1) : decoded;
      } catch {
        // Handle cross-platform file:///C:/... URLs when running on POSIX (and vice versa)
        if (/^file:\/\/\/[a-zA-Z]:\//.test(rawUrl)) {
          return decodeURIComponent(rawUrl.slice('file:///'.length));
        }
        return rawUrl;
      }
    }

    const pathMatch = line.match(absPathRe);
    if (pathMatch) {
      return pathMatch[1];
    }
  }
  return undefined;
}

/**
 * Redirect any `dist/esm` anchor path to its paired `dist/cjs` tree so
 * `createRequire(anchor)` loads CommonJS siblings cleanly across all Node 18+
 * versions without requiring experimental `require(esm)`.
 */
export function redirectEsmToCjsAnchor(anchorPath: string): string {
  const esmSeg = `${sep}dist${sep}esm${sep}`;
  const cjsSeg = `${sep}dist${sep}cjs${sep}`;
  if (anchorPath.includes(esmSeg)) {
    return anchorPath.replace(esmSeg, cjsSeg);
  }
  if (anchorPath.includes('/dist/esm/')) {
    return anchorPath.replace('/dist/esm/', '/dist/cjs/');
  }
  if (anchorPath.includes('\\dist\\esm\\')) {
    return anchorPath.replace('\\dist\\esm\\', '\\dist\\cjs\\');
  }
  return anchorPath;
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
    anchor = findModuleFileFromStack(subpathNoExt);
  }

  if (anchor) {
    anchor = redirectEsmToCjsAnchor(anchor);
  }

  if (!anchor) {
    const relJs = `${subpathNoExt.replace(/\.(?:[cm]?js|ts)$/, '')}.js`;
    const candidates = [
      join(process.cwd(), 'dist', 'cjs', relJs),
      join(process.cwd(), 'node_modules', 'bitbadges', 'dist', 'cjs', relJs),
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
    join(process.cwd(), 'node_modules', 'bitbadges', 'dist', 'cjs', parentRel, filename),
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
