/**
 * Central resource registry.
 *
 * Mirrors the tool registry (src/tools/registry.ts). Single source of truth
 * for every builder resource so the stdio server and library consumers
 * (bitbadges-cli, bitbadgeschaind) see the same surface.
 *
 * A resource is a static-ish document addressed by URI. Unlike tools, reads
 * are idempotent and take no args — each entry holds lightweight metadata
 * inline and lazily loads its ~363 KB markdown/JSON corpus only when `.read()`
 * is actually invoked.
 */

import { loadSyncModule } from '../utils/lazyRequire.js';

export interface ResourceInfo {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface ResourceEntry {
  info: ResourceInfo;
  read: () => string;
}

const moduleCache = new Map<string, any>();

function loadResourceModule<T = any>(specifier: string): T {
  const cached = moduleCache.get(specifier);
  if (cached) return cached as T;
  const cjsReq = typeof module !== 'undefined' && typeof module.require === 'function' ? module.require.bind(module) : undefined;
  const dirHint = typeof __dirname === 'string' ? __dirname : undefined;
  const loaded = loadSyncModule<T>('builder/resources/registry', specifier, cjsReq, dirHint);
  moduleCache.set(specifier, loaded);
  return loaded;
}

const RESOURCE_SPECS: ReadonlyArray<{
  info: ResourceInfo;
  read: () => string;
}> = [
  {
    info: {
      uri: 'bitbadges://tokens/registry',
      name: 'Token Registry',
      description: 'IBC denoms, symbols, decimals, and pre-generated backing addresses for BitBadges',
      mimeType: 'application/json'
    },
    read: () => JSON.stringify(loadResourceModule('./tokenRegistry.js').getTokenRegistryContent(), null, 2)
  },
  {
    info: {
      uri: 'bitbadges://rules/critical',
      name: 'Critical Rules',
      description: 'Critical rules that must be followed when building BitBadges transactions',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./masterPrompt.js').getMasterPromptContent()
  },
  {
    info: {
      uri: 'bitbadges://skills/all',
      name: 'Skill Instructions',
      description: 'Instructions for all builder skills',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./skillInstructions.js').formatSkillInstructionsForDisplay()
  },
  {
    info: {
      uri: 'bitbadges://docs/concepts',
      name: 'Core Concepts',
      description: 'Core BitBadges concepts: transferability, approvals, permissions, balances, and address lists',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./conceptsDocs.js').getConceptsDocsContent()
  },
  {
    info: {
      uri: 'bitbadges://docs/examples',
      name: 'Full Examples',
      description: 'Complete transaction JSON examples for NFT collections, fungible tokens, and Smart Tokens',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./examplesDocs.js').getExamplesDocsContent()
  },
  {
    info: {
      uri: 'bitbadges://recipes/all',
      name: 'Code Recipes & Decision Matrices',
      description: 'Code snippets and decision matrices for common BitBadges operations',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./recipes.js').getRecipesContent()
  },
  {
    info: {
      uri: 'bitbadges://learnings/all',
      name: 'Learnings & Gotchas',
      description: 'Known gotchas, tips, and discoveries from building with BitBadges',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./learnings.js').getLearningsContent()
  },
  {
    info: {
      uri: 'bitbadges://errors/patterns',
      name: 'Error Patterns',
      description: 'Common error messages mapped to diagnoses and fixes',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./errorPatterns.js').getErrorPatternsContent()
  },
  {
    info: {
      uri: 'bitbadges://docs/frontend',
      name: 'Reference Frontend Patterns',
      description: 'Patterns from the BitBadges reference frontend (Next.js + Ant Design). Adapt to your own stack as needed.',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./frontendDocs.js').getFrontendDocsContent()
  },
  {
    info: {
      uri: 'bitbadges://workflows/all',
      name: 'Workflow Chains',
      description: 'Step-by-step tool chains for common multi-step BitBadges operations',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./workflows.js').getWorkflowsContent()
  },
  {
    info: {
      uri: 'bitbadges://schema/token-builder',
      name: 'Token Builder Schema',
      description: 'Annotated schema for collection building: design axes, field reference, approval patterns, permission presets, and validation checklist',
      mimeType: 'text/markdown'
    },
    read: () => loadResourceModule('./tokenSchema.js').getTokenSchemaContent()
  }
];

export const resourceRegistry: Record<string, ResourceEntry> = Object.fromEntries(
  RESOURCE_SPECS.map((entry) => [entry.info.uri, entry])
);

/** List every registered resource metadata block in registry order. */
export function listResources(): ResourceInfo[] {
  return Object.values(resourceRegistry).map((e) => e.info);
}

export interface ReadResourceResult {
  uri: string;
  mimeType: string;
  text: string;
  isError?: boolean;
}

/**
 * Read a resource by URI asynchronously using static-literal dynamic imports
 * so bundlers (Next.js / webpack / esbuild / Vercel) can statically trace and
 * bundle every resource while keeping startup cost at 0 KB.
 */
export async function readResourceAsync(uri: string): Promise<ReadResourceResult> {
  const entry = resourceRegistry[uri];
  if (!entry) {
    return {
      uri,
      mimeType: 'text/plain',
      text: `Unknown resource: ${uri}`,
      isError: true
    };
  }
  try {
    let text: string;
    switch (uri) {
      case 'bitbadges://tokens/registry':
        text = JSON.stringify((await import('./tokenRegistry.js')).getTokenRegistryContent(), null, 2);
        break;
      case 'bitbadges://rules/critical':
        text = (await import('./masterPrompt.js')).getMasterPromptContent();
        break;
      case 'bitbadges://skills/all':
        text = (await import('./skillInstructions.js')).formatSkillInstructionsForDisplay();
        break;
      case 'bitbadges://docs/concepts':
        text = (await import('./conceptsDocs.js')).getConceptsDocsContent();
        break;
      case 'bitbadges://docs/examples':
        text = (await import('./examplesDocs.js')).getExamplesDocsContent();
        break;
      case 'bitbadges://recipes/all':
        text = (await import('./recipes.js')).getRecipesContent();
        break;
      case 'bitbadges://learnings/all':
        text = (await import('./learnings.js')).getLearningsContent();
        break;
      case 'bitbadges://errors/patterns':
        text = (await import('./errorPatterns.js')).getErrorPatternsContent();
        break;
      case 'bitbadges://docs/frontend':
        text = (await import('./frontendDocs.js')).getFrontendDocsContent();
        break;
      case 'bitbadges://workflows/all':
        text = (await import('./workflows.js')).getWorkflowsContent();
        break;
      case 'bitbadges://schema/token-builder':
        text = (await import('./tokenSchema.js')).getTokenSchemaContent();
        break;
      default:
        text = entry.read();
        break;
    }
    return {
      uri,
      mimeType: entry.info.mimeType,
      text
    };
  } catch (error) {
    return {
      uri,
      mimeType: 'text/plain',
      text: `Error reading resource: ${error instanceof Error ? error.message : String(error)}`,
      isError: true
    };
  }
}

/**
 * Read a resource by URI. Never throws — unknown URIs return an error result.
 */
export function readResource(uri: string): ReadResourceResult {
  const entry = resourceRegistry[uri];
  if (!entry) {
    return {
      uri,
      mimeType: 'text/plain',
      text: `Unknown resource: ${uri}`,
      isError: true
    };
  }
  try {
    return {
      uri,
      mimeType: entry.info.mimeType,
      text: entry.read()
    };
  } catch (error) {
    return {
      uri,
      mimeType: 'text/plain',
      text: `Error reading resource: ${error instanceof Error ? error.message : String(error)}`,
      isError: true
    };
  }
}
