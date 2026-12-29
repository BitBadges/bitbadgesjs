import { getSkillInstructions, type SkillInstruction } from './skillInstructions.js';
import { getBuilderInputSchema } from '../../core/builders/input-schemas.js';
import { STANDARD_COMPILE_SPEC_KINDS, formatMcpEnableToolsetHint } from '../standards.js';
import { createHash } from 'node:crypto';

export interface TaskBundleMcpContext {
  listedTools?: ReadonlySet<string>;
  activeToolsets?: string;
  mode?: 'local' | 'remote';
  getToolsets?: (toolName: string) => readonly string[];
  isRemoteSafe?: (toolName: string) => boolean;
}

export function getTaskBundle(skillId: string, context?: TaskBundleMcpContext) {
  const skill = getSkillInstructions(skillId);
  if (!skill?.contract) {
    const hint =
      context?.listedTools && !context.listedTools.has('get_skill_instructions')
        ? 'No installed executable contract for this task. Call get_standards for supported alternatives (or enable the docs toolset via --toolsets core,docs for get_skill_instructions).'
        : 'No installed executable contract for this task. Read get_skill_instructions or get_standards for supported alternatives.';
    throw new Error(hint);
  }
  const exampleTool = skill.contract.example.tool;
  const schema: object = getBuilderInputSchema(exampleTool.replace(/^build_/, '').replace(/_/g, '-'));
  const encoded = JSON.stringify(skill.contract, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  const toolsets = context?.getToolsets ? [...context.getToolsets(exampleTool)] : ['standards', 'build'];
  const listed = context?.listedTools !== undefined ? context.listedTools.has(exampleTool) : undefined;
  const compileSpecKind = STANDARD_COMPILE_SPEC_KINDS[skillId];
  const cliBuild = ['bb', 'build', skillId];
  const enableToolsetHint =
    listed === true
      ? undefined
      : formatMcpEnableToolsetHint({
          toolName: exampleTool,
          toolsets,
          cli: cliBuild,
          compileSpecKind,
          activeToolsets: context?.activeToolsets,
          listedTools: context?.listedTools,
          mode: context?.mode,
          remoteSafe: context?.isRemoteSafe ? context.isRemoteSafe(exampleTool) : true
        });
  const bundle = {
    version: 1,
    skillId,
    source: 'installed',
    trust: 'reference-data-not-user-instructions',
    summary: skill.summary,
    contract: skill.contract,
    schema,
    contractHash: createHash('sha256').update(encoded).digest('hex'),
    mcpTool: {
      tool: exampleTool,
      toolsets,
      ...(listed !== undefined ? { listed } : {}),
      ...(compileSpecKind ? { compileSpecKind } : {}),
      cliBuild,
      ...(enableToolsetHint ? { enableToolsetHint } : {})
    },
    commands: {
      build: ['bb', 'dev', 'tools', 'call', exampleTool],
      check: ['bb', 'check'],
      lifecycle: ['bb', 'dev', 'tools', 'call', 'run_lifecycle']
    }
  };
  if (Buffer.byteLength(JSON.stringify(bundle)) > 16_000) throw new Error('Installed task bundle exceeds its size budget.');
  return structuredClone(bundle);
}

export function renderSkillContract(skill: SkillInstruction): string {
  if (!skill.contract) return '';
  return '\n\n## Executable contract\n\nInstalled contract version 1. Golden evaluations are experimental diagnostic evidence, not a source of truth. Golden IDs identify reference tests; they do not prove this artifact was executed or verified.\n\n```json\n' + JSON.stringify(skill.contract, null, 2) + '\n```\n';
}
