#!/usr/bin/env bun
/**
 * Generate docs pages from builder skill instructions.
 *
 * Source of truth: src/builder/resources/skillInstructions.ts
 * Output: docs checkout's agents/skills/ (or DOCS_OUTPUT_DIR).
 *
 * Usage: bun scripts/gen-skill-docs.ts
 *        bun scripts/gen-skill-docs.ts --check
 *        (optional) DOCS_OUTPUT_DIR=/path/to/override bun scripts/gen-skill-docs.ts [--check]
 *        (optional) DOCS_DIR=/path/to/docs-repo bun scripts/gen-skill-docs.ts [--check]
 */

import { SKILL_INSTRUCTIONS } from '../src/builder/resources/skillInstructions.js';
import { renderSkillContract } from '../src/builder/resources/taskBundles.js';
import { writeFileSync as writeOutput, readFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { resolveRelatedRepo } from './related-repo';

const isCheckMode = process.argv.includes('--check');

function writeFileSync(path: string, content: string): void {
  if (isCheckMode) {
    if (readFileSync(path, 'utf8') !== content) {
      throw new Error('Generated skill documentation drift: ' + path);
    }
  } else {
    writeOutput(path, content);
  }
}

const DOCS_DIR =
  process.env.DOCS_OUTPUT_DIR ||
  join(resolveRelatedRepo('docs', process.env.DOCS_DIR), 'agents/skills');

if (!isCheckMode) {
  mkdirSync(DOCS_DIR, { recursive: true });
}

const categoryLabels: Record<string, string> = {
  'token-type': 'Token Types',
  standard: 'Standards',
  approval: 'Approval Patterns',
  feature: 'Features',
  advanced: 'Advanced',
};

// Group skills by category for the README
const byCategory = new Map<string, typeof SKILL_INSTRUCTIONS>();
for (const skill of SKILL_INSTRUCTIONS) {
  const list = byCategory.get(skill.category) || [];
  list.push(skill);
  byCategory.set(skill.category, list);
}

// Generate individual skill pages
for (const skill of SKILL_INSTRUCTIONS) {
  const filename = `${skill.id}.md`;
  const refs = skill.referenceCollectionIds?.length
    ? `\n\n## Reference Collections\n\n${skill.referenceCollectionIds
        .map((id) => `- [Collection ${id}](https://bitbadges.io/collections/${id})`)
        .join('\n')}`
    : '';

  const content = `# ${skill.name}

> ${skill.description}

**Category:** ${categoryLabels[skill.category] || skill.category}

## Summary

${skill.summary}

## Instructions

${skill.instructions}${renderSkillContract(skill)}${refs}
`;

  writeFileSync(join(DOCS_DIR, filename), content);
}

// Generate README index
const categoryOrder = ['token-type', 'standard', 'approval', 'feature', 'advanced'];
let readme = `# 🤖 Builder Skills

These pages document every guided build skill available in the BitBadges Builder (shipped as part of [bitbadges](https://github.com/BitBadges/bitbadgesjs)). Each skill provides step-by-step instructions for building a specific type of token or configuring a specific feature.

> **Tip:** If you're using the BitBadges builder in Claude, Cursor, or another AI tool via the MCP server (\`npx bitbadges bitbadges-builder\`) or the \`bitbadges-cli\` (\`build\`, \`tool\`, \`skills\`, …) command surface, these instructions are loaded automatically when you select a skill. These pages are provided as a human-readable reference.

`;

for (const cat of categoryOrder) {
  const skills = byCategory.get(cat);
  if (!skills?.length) continue;
  readme += `## ${categoryLabels[cat] || cat}\n\n`;
  for (const skill of skills) {
    readme += `- [${skill.name}](${skill.id}.md) — ${skill.description}\n`;
  }
  readme += '\n';
}

writeFileSync(join(DOCS_DIR, 'README.md'), readme);

if (isCheckMode) {
  console.log(`\n✅ Verified ${SKILL_INSTRUCTIONS.length} skill pages + README in ${DOCS_DIR}`);
} else {
  // Print SUMMARY.md lines for easy copy-paste
  console.log('\n=== Add these lines to SUMMARY.md as a top-level section ===\n');
  console.log('## 🤖 Builder Skills\n');
  console.log('* [Overview](agents/skills/README.md)');
  for (const skill of SKILL_INSTRUCTIONS) {
    console.log(`  * [${skill.name}](agents/skills/${skill.id}.md)`);
  }

  console.log(`\n✅ Generated ${SKILL_INSTRUCTIONS.length} skill pages + README in ${DOCS_DIR}`);
}
