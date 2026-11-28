/**
 * Failure-to-Eval Golden Case Scaffolder (BB-364).
 *
 * Validates & strictly scrubs failure telemetry clusters, deterministically evaluates
 * the spec against `compileSpec` / `verifyStandardsDeterministic`, and produces both
 * a runnable golden eval fixture and generated Jest TypeScript test source code.
 */

import { createHash } from 'node:crypto';
import {
  compileSpec,
  verifyStandardsDeterministic,
  type BitBadgesSpec
} from '../spec/index.js';
import { containsSensitiveTelemetry, scrubSensitiveTelemetryWithReport } from './scrubber.js';

export interface FailureCluster {
  id?: string;
  title: string;
  description?: string;
  failureMessage?: string;
  spec: BitBadgesSpec;
  expectedDiagnostics?: string[];
  expectedStandards?: string[];
  tags?: string[];
  telemetry?: Record<string, unknown>;
}

export interface GoldenEvalCase {
  id: string;
  description: string;
  spec: BitBadgesSpec;
  expectedDiagnostics: string[];
  expectedStandards: string[];
  tags: string[];
  scrubbedMetadata: {
    redactionsApplied: number;
    redactedCategories: string[];
    failureSummary?: string;
  };
  jestTestSource: string;
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function buildDeterministicId(title: string, spec: BitBadgesSpec, expectedDiagnostics: string[]): string {
  const canonical = JSON.stringify({
    title,
    kind: spec.kind,
    ledger: spec.ledger ?? 'cosmos',
    name: spec.name,
    expectedDiagnostics
  });
  const hash = createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 8);
  const slug = slugify(title) || 'failure-case';
  return `golden-${slug}-${hash}`;
}

function generateJestTestSource(fixture: {
  id: string;
  description: string;
  spec: BitBadgesSpec;
  expectedDiagnostics: string[];
  expectedStandards: string[];
  tags: string[];
}): string {
  const safeId = JSON.stringify(fixture.id);
  const safeDesc = JSON.stringify(`${fixture.id}: ${fixture.description}`);
  const specJson = JSON.stringify(fixture.spec, null, 2)
    .split('\n')
    .map((line, i) => (i === 0 ? line : `    ${line}`))
    .join('\n');

  const lines: string[] = [
    `import { compileSpec, verifyStandardsDeterministic } from '../spec/index.js';`,
    ``,
    `describe(${JSON.stringify(`Golden Eval Regression (${fixture.id})`)}, () => {`,
    `  it(${safeDesc}, () => {`,
    `    const fixtureId = ${safeId};`,
    `    const spec = ${specJson} as const;`,
    `    const res = compileSpec(spec as any);`
  ];

  if (fixture.expectedDiagnostics.length > 0) {
    lines.push(`    expect(fixtureId).toBe(${safeId});`);
    lines.push(`    expect(res.ok).toBe(false);`);
    lines.push(`    if (res.ok) return;`);
    lines.push(`    const codes = res.diagnostics.map((d) => d.code);`);
    for (const code of fixture.expectedDiagnostics) {
      lines.push(`    expect(codes).toContain(${JSON.stringify(code)});`);
    }
  } else {
    lines.push(`    expect(fixtureId).toBe(${safeId});`);
    lines.push(`    expect(res.ok).toBe(true);`);
    lines.push(`    if (!res.ok) return;`);
    lines.push(`    const report = verifyStandardsDeterministic(res.compiled.collection);`);
    lines.push(`    expect(report.allClaimedVerified).toBe(true);`);
    if (fixture.expectedStandards.length > 0) {
      lines.push(
        `    expect(report.verifiedStandards).toEqual(expect.arrayContaining(${JSON.stringify(fixture.expectedStandards)}));`
      );
    }
  }

  lines.push(`  });`);
  lines.push(`});`);
  lines.push(``);
  return lines.join('\n');
}

/**
 * Validate and scrub a failure cluster into a deterministic golden eval fixture + Jest test source.
 */
export function scaffoldGoldenCaseFromFailure(cluster: FailureCluster): GoldenEvalCase {
  if (!cluster || typeof cluster !== 'object') {
    throw new Error('Failure cluster must be a non-null object');
  }
  if (typeof cluster.title !== 'string' || !cluster.title.trim()) {
    throw new Error('Failure cluster requires a non-empty `title`');
  }
  if (!cluster.spec || typeof cluster.spec !== 'object') {
    throw new Error('Failure cluster requires a `spec` object');
  }
  if (typeof cluster.spec.kind !== 'string' || !cluster.spec.kind.trim()) {
    throw new Error('Failure cluster `spec.kind` is required');
  }

  // Strictly scrub ALL telemetry fields before processing or generating code
  const { scrubbed, redactionsApplied, redactedCategories } = scrubSensitiveTelemetryWithReport(cluster);

  const compileRes = compileSpec(scrubbed.spec);
  let expectedDiagnostics: string[];
  let expectedStandards: string[];

  if (Array.isArray(scrubbed.expectedDiagnostics) && scrubbed.expectedDiagnostics.length > 0) {
    expectedDiagnostics = Array.from(new Set(scrubbed.expectedDiagnostics.map(String))).sort();
  } else if (!compileRes.ok) {
    expectedDiagnostics = Array.from(new Set(compileRes.diagnostics.map((d) => d.code))).sort();
  } else {
    expectedDiagnostics = [];
  }

  if (Array.isArray(scrubbed.expectedStandards) && scrubbed.expectedStandards.length > 0) {
    expectedStandards = Array.from(new Set(scrubbed.expectedStandards.map(String))).sort();
  } else if (compileRes.ok) {
    const report = verifyStandardsDeterministic(compileRes.compiled.collection);
    expectedStandards = Array.from(new Set(report.verifiedStandards)).sort();
  } else {
    expectedStandards = [];
  }

  const id =
    typeof scrubbed.id === 'string' && scrubbed.id.trim()
      ? slugify(scrubbed.id) || buildDeterministicId(scrubbed.title, scrubbed.spec, expectedDiagnostics)
      : buildDeterministicId(scrubbed.title, scrubbed.spec, expectedDiagnostics);

  const description = (scrubbed.description?.trim() || scrubbed.title.trim()).slice(0, 500);
  const tagSet = new Set<string>([
    `kind:${scrubbed.spec.kind}`,
    `ledger:${scrubbed.spec.ledger ?? 'cosmos'}`,
    expectedDiagnostics.length > 0 ? 'expect:diagnostic' : 'expect:valid'
  ]);
  for (const tag of scrubbed.tags ?? []) {
    if (typeof tag === 'string' && tag.trim()) {
      tagSet.add(tag.trim().toLowerCase());
    }
  }
  const tags = Array.from(tagSet).sort();

  const jestTestSource = generateJestTestSource({
    id,
    description,
    spec: scrubbed.spec,
    expectedDiagnostics,
    expectedStandards,
    tags
  });

  // Final defense-in-depth guarantee: never emit unredacted secrets in scaffolded output
  if (containsSensitiveTelemetry(jestTestSource)) {
    throw new Error('Scaffolding aborted: sensitive telemetry detected in generated golden test source');
  }

  return {
    id,
    description,
    spec: scrubbed.spec,
    expectedDiagnostics,
    expectedStandards,
    tags,
    scrubbedMetadata: {
      redactionsApplied,
      redactedCategories,
      ...(scrubbed.failureMessage ? { failureSummary: scrubbed.failureMessage } : {})
    },
    jestTestSource
  };
}
