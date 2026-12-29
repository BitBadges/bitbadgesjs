/**
 * Tests for the centralized tool dispatch in `callTool` — specifically the
 * pre-flight argument validator and the Zod-error formatter that round 4
 * added to catch LLM-agent footguns:
 *
 *   - missing required field → handler crashes with "Cannot read properties
 *     of undefined" instead of "Missing required field 'X'"
 *   - typo'd arg key → handler silently treats as missing, agent thinks
 *     the call succeeded but state never got set
 *   - Zod errors → raw JSON dump that's hard for both humans and LLMs to
 *     parse
 *
 * The validator is generic — it walks the tool's JSON Schema `inputSchema`
 * and uses `required` + `additionalProperties: false`. Tests below exercise
 * a representative sample of real registered tools rather than mocks, so
 * any wiring drift surfaces here.
 */

import { callTool, toolRegistry } from './registry.js';
import { getAllSkillInstructions, getSkillInstructions } from '../resources/index.js';

describe('agent result contracts', () => {
  it('lists canonical skill summaries for progressive discovery', async () => {
    const response = await callTool('list_skills', {});
    expect(response.isError).toBeFalsy();
    expect(response.result.map((skill: any) => skill.id)).toEqual(getAllSkillInstructions().map((skill) => skill.id));
    expect(response.result.every((skill: any) => skill.description && !skill.instructions)).toBe(true);
  });

  it('marks a handler-reported failure as an error without losing its recovery context', async () => {
    const failure = { success: false, error: 'Unavailable', retrySafe: false, requestId: 'request-test' };
    const original = toolRegistry.get_current_timestamp.run;
    toolRegistry.get_current_timestamp.run = () => failure;
    try {
      const response = await callTool('get_current_timestamp', {});
      expect(response.isError).toBe(true);
      expect(response.result).toEqual(failure);
    } finally {
      toolRegistry.get_current_timestamp.run = original;
    }
  });
});

describe('callTool — pre-flight arg validation', () => {
  describe('missing required field', () => {
    it('generate_unique_id with no prefix → friendly error, not "undefined_xxx"', async () => {
      const res = await callTool('generate_unique_id', {});
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/Missing required field/);
      expect(res.text).toMatch(/prefix/);
      expect(res.result).toBeNull();
    });

    it('generate_unique_id with empty-string prefix → rejected (not "undefined_xxx")', async () => {
      const res = await callTool('generate_unique_id', { prefix: '' });
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/Missing required field/);
    });

    it('query_balance with no args → friendly error listing both required fields', async () => {
      const res = await callTool('query_balance', {});
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/Missing required fields?/);
      expect(res.text).toMatch(/collectionId/);
      expect(res.text).toMatch(/address/);
    });

    it('query_balance with one of two required → flags the missing one in the "Missing:" line', async () => {
      const res = await callTool('query_balance', { collectionId: '42' });
      expect(res.isError).toBe(true);
      // The error message has two parts: "Missing required field: address."
      // and "Expected: collectionId, address" (full required list). Check
      // that `address` shows up in the missing list.
      expect(res.text).toMatch(/Missing required field: address/);
    });

    it('set_valid_token_ids with sessionId only → flags missing tokenIds', async () => {
      const res = await callTool('set_valid_token_ids', { sessionId: 'spec-test' });
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/tokenIds/);
    });

    it('set_valid_token_ids with truly-wrong key → catches via missing-required path', async () => {
      // LLM agents typo arg names; the validator should refuse the call
      // before the handler crashes / silently succeeds.
      const res = await callTool('set_valid_token_ids', {
        sessionId: 'spec-test',
        badgeIds: [{ start: '1', end: '10' }] // wrong key
      });
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/tokenIds/);
    });
  });

  describe('unknown tool', () => {
    it('returns isError without crashing', async () => {
      const res = await callTool('totally_fake_tool_xxx', { foo: 'bar' });
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/Unknown tool/);
      expect(res.result).toBeNull();
    });
  });

  describe('happy path', () => {
    it('get_current_timestamp with no args → succeeds (no required fields)', async () => {
      const res = await callTool('get_current_timestamp', {});
      expect(res.isError).toBeFalsy();
      expect(res.result).not.toBeNull();
    });

    it('generate_unique_id with valid prefix → succeeds', async () => {
      const res = await callTool('generate_unique_id', { prefix: 'spec-test' });
      expect(res.isError).toBeFalsy();
      expect((res.result as any).success).toBe(true);
      expect((res.result as any).ids[0]).toMatch(/^spec-test_[a-f0-9]+$/);
    });
  });

  describe('verify_ownership shorthand (backlog #0225)', () => {
    // These exercise the registry dispatch → preflight → handler path for the
    // restored shorthand form. The API call itself will fail (no API key in
    // the test env) but that's fine — we only care that preflight accepts
    // `{address, collectionId}` and that the request reaches the handler.
    it('accepts `address` + `collectionId` through preflight (shorthand)', async () => {
      const res = await callTool('verify_ownership', {
        address: 'bb1abcxyzabcxyzabcxyzabcxyzabcxyz',
        collectionId: '42'
      });
      expect(res.result).not.toBeNull();
      expect(typeof (res.result as any).success).toBe('boolean');
      expect(Boolean(res.isError)).toBe((res.result as any).success === false);
    });

    it('missing both `collectionId` and `requirements` → handler-level error (not preflight)', async () => {
      const res = await callTool('verify_ownership', {
        address: 'bb1abcxyzabcxyzabcxyzabcxyzabcxyz'
      });
      expect(res.isError).toBe(true);
      expect((res.result as any).success).toBe(false);
      expect((res.result as any).error).toMatch(/collectionId.*requirements|requirements.*collectionId/);
    });

    it('missing `address` → preflight rejects before the handler runs', async () => {
      const res = await callTool('verify_ownership', { collectionId: '42' });
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/Missing required field/);
      expect(res.text).toMatch(/address/);
    });
  });

  describe('coverage sanity', () => {
    it('all 51+ registered tools have an inputSchema', () => {
      // If a tool slips into the registry without an inputSchema, the
      // validator silently passes through and the handler is unguarded.
      // Catch the regression here.
      const missing: string[] = [];
      for (const [name, entry] of Object.entries(toolRegistry)) {
        const schema = (entry as any).tool?.inputSchema;
        if (!schema || typeof schema !== 'object') {
          missing.push(name);
        }
      }
      expect(missing).toEqual([]);
    });
  });

  describe('get_skill_instructions — description stays in sync with SKILL_INSTRUCTIONS (backlog #0241)', () => {
    const entry = (toolRegistry as any).get_skill_instructions;
    const tool = entry.tool;
    const realIds = getAllSkillInstructions().map((s) => s.id).sort();

    it('tool description lists every real skill ID', () => {
      for (const id of realIds) {
        expect(tool.description).toContain(id);
      }
    });

    it('skillId parameter description lists every real skill ID', () => {
      const paramDesc = tool.inputSchema.properties.skillId.description as string;
      for (const id of realIds) {
        expect(paramDesc).toContain(id);
      }
    });

    it('tool description does not mention retired skills (ai-criteria-gate, verified)', () => {
      expect(tool.description).not.toMatch(/ai-criteria-gate/);
      expect(tool.description).not.toMatch(/\bverified\b/);
    });
  });

  describe('address-list skill instruction (backlog #0240)', () => {
    it('appears exactly once in SKILL_INSTRUCTIONS', () => {
      const matches = getAllSkillInstructions().filter((s) => s.id === 'address-list');
      expect(matches).toHaveLength(1);
    });

    it('getSkillInstructions returns the authoritative entry with manager-add + manager-remove approvalIds', () => {
      const skill = getSkillInstructions('address-list');
      expect(skill).not.toBeNull();
      // The authoritative entry explicitly documents the EXACT approvalIds
      // the frontend depends on.
      expect(skill!.instructions).toMatch(/manager-add/);
      expect(skill!.instructions).toMatch(/manager-remove/);
      expect(skill!.instructions).toMatch(/bb1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqs7gvmv/);
    });
  });
});

describe('required-field preflight treats "" as a value, not a gap', () => {
  // The system prompt tells the model to send image: "" when the user
  // uploaded no art (agent/prompt.ts IMAGES_SECTION), and get_transaction
  // auto-fills blanks with generated SVG art. Rejecting "" made the
  // documented happy path fail on the two most-called tools, with an error
  // that contradicted the prompt.
  it('accepts an empty image on set_collection_metadata', async () => {
    const res = await callTool('set_collection_metadata', {
      sessionId: 'ses_preflight_1',
      name: 'Demo',
      description: 'A demo collection.',
      image: ''
    });
    expect(res.isError).toBeFalsy();
  });

  it('accepts an empty image on set_token_metadata', async () => {
    const res = await callTool('set_token_metadata', {
      sessionId: 'ses_preflight_2',
      tokenIds: [{ start: '1', end: '1' }],
      name: 'Token',
      description: 'A token.',
      image: ''
    });
    expect(res.isError).toBeFalsy();
  });

  it('still rejects a genuinely absent required field', async () => {
    const res = await callTool('set_collection_metadata', { sessionId: 'ses_preflight_3', name: 'Demo', description: 'd' });
    expect(res.isError).toBe(true);
    expect(res.text).toContain('image');
  });
});

describe('lazy startup parity — SKILL_IDS & resourceRegistry metadata stay in sync', () => {
  it('SKILL_IDS matches sorted SKILL_INSTRUCTIONS IDs exactly', async () => {
    const { SKILL_IDS } = await import('../resources/skillIds.js');
    expect([...SKILL_IDS]).toEqual(getAllSkillInstructions().map((s) => s.id).sort());
  });

  it('resourceRegistry metadata matches individual resource module exports and readResourceAsync matches readResource', async () => {
    const { listResources, readResource, readResourceAsync } = await import('../resources/registry.js');
    const resourcesIndex = await import('../resources/index.js');
    const byUri = new Map(listResources().map((r) => [r.uri, r]));
    const expectedInfos = [
      resourcesIndex.tokenRegistryResourceInfo,
      resourcesIndex.masterPromptResourceInfo,
      resourcesIndex.conceptsDocsResourceInfo,
      resourcesIndex.examplesDocsResourceInfo,
      resourcesIndex.recipesResourceInfo,
      resourcesIndex.learningsResourceInfo,
      resourcesIndex.errorPatternsResourceInfo,
      resourcesIndex.frontendDocsResourceInfo,
      resourcesIndex.workflowsResourceInfo,
      resourcesIndex.tokenSchemaResourceInfo
    ];
    for (const info of expectedInfos) {
      expect(byUri.get(info.uri)).toEqual(info);
      const read = readResource(info.uri);
      expect(read.isError).toBeFalsy();
      expect(read.text.length).toBeGreaterThan(0);
      expect(await readResourceAsync(info.uri)).toEqual(read);
    }
    const skillsRead = readResource('bitbadges://skills/all');
    expect(skillsRead.isError).toBeFalsy();
    expect(skillsRead.text.length).toBeGreaterThan(0);
    expect(await readResourceAsync('bitbadges://skills/all')).toEqual(skillsRead);
  });

  it('inlined schemas for search_knowledge_base and diagnose_error stay in sync with utility modules', async () => {
    const { searchKnowledgeBaseTool } = await import('./utilities/searchKnowledgeBase.js');
    const { diagnoseErrorTool } = await import('./utilities/diagnoseError.js');
    expect(toolRegistry.search_knowledge_base.tool).toEqual(searchKnowledgeBaseTool);
    expect(toolRegistry.diagnose_error.tool).toEqual(diagnoseErrorTool);
    const searchRes = await callTool('search_knowledge_base', { query: 'approval' });
    expect(searchRes.isError).toBeFalsy();
    expect(searchRes.result.results.length).toBeGreaterThan(0);
    const diagRes = await callTool('diagnose_error', { error: 'out of gas' });
    expect(diagRes.isError).toBeFalsy();
    expect(diagRes.result.success).toBe(true);
  });
});
