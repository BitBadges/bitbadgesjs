/**
 * Command-tree shape tests for subscriptions.ts. Underlying helpers are
 * exercised in core/subscriptions.spec.ts and core/subscriptions-v2.spec.ts;
 * this spec guards the CLI surface.
 */

import { subscriptionsCommand } from './subscriptions.js';

describe('subscriptionsCommand shape', () => {
  it('exposes the documented subcommand verbs (v1 + v2)', () => {
    const names = subscriptionsCommand.commands.map((c) => c.name()).sort();
    // Per-standard `build` removed in CLI v2 (#0399); use `bb build subscription`.
    expect(names).toEqual([
      'cancel',
      'change-plan',
      'charge-due',
      'claim',
      'enable-renewal',
      'list',
      'status',
      'subscribe',
      'team-seats',
      'verify-access'
    ]);
  });

  it('charge-due requires --creator and accepts --tier + --dry-run', () => {
    const cmd = subscriptionsCommand.commands.find((c) => c.name() === 'charge-due');
    expect(cmd).toBeDefined();
    const required = (cmd! as any).options.filter((o: any) => o.required).map((o: any) => o.long);
    expect(required).toContain('--creator');
    const flagNames = (cmd! as any).options.map((o: any) => o.long);
    expect(flagNames).toContain('--tier');
    expect(flagNames).toContain('--dry-run');
  });

  it('tx-build subcommands require --creator', () => {
    for (const verb of ['claim', 'enable-renewal', 'cancel', 'subscribe', 'change-plan', 'team-seats']) {
      const c = subscriptionsCommand.commands.find((cmd) => cmd.name() === verb);
      expect(c).toBeDefined();
      const required = (c! as any).options.filter((o: any) => o.required).map((o: any) => o.long);
      expect(required).toContain('--creator');
    }
  });

  it('status and verify-access require --address', () => {
    for (const verb of ['status', 'verify-access']) {
      const cmd = subscriptionsCommand.commands.find((c) => c.name() === verb);
      const required = (cmd! as any).options.filter((o: any) => o.required).map((o: any) => o.long);
      expect(required).toContain('--address');
    }
  });

  it('tx-build verbs take --tier as an optional flag', () => {
    for (const verb of ['claim', 'enable-renewal', 'cancel', 'subscribe', 'team-seats']) {
      const c = subscriptionsCommand.commands.find((cmd) => cmd.name() === verb);
      const flagNames = (c! as any).options.map((o: any) => o.long);
      expect(flagNames).toContain('--tier');
    }
  });

  it('claim and subscribe support --recipient gifting flag', () => {
    for (const verb of ['claim', 'subscribe']) {
      const c = subscriptionsCommand.commands.find((cmd) => cmd.name() === verb);
      const flagNames = (c! as any).options.map((o: any) => o.long);
      expect(flagNames).toContain('--recipient');
    }
  });

  it('change-plan exposes --to-tier (required), --from-tier, --effective-at, --tip, --approval-id', () => {
    const c = subscriptionsCommand.commands.find((cmd) => cmd.name() === 'change-plan');
    const required = (c! as any).options.filter((o: any) => o.required).map((o: any) => o.long);
    expect(required).toContain('--to-tier');
    const flagNames = (c! as any).options.map((o: any) => o.long);
    expect(flagNames).toEqual(expect.arrayContaining(['--from-tier', '--to-tier', '--effective-at', '--tip', '--approval-id']));
  });

  it('enable-renewal + subscribe take --tip and --approval-id', () => {
    for (const verb of ['enable-renewal', 'subscribe']) {
      const c = subscriptionsCommand.commands.find((cmd) => cmd.name() === verb);
      const flagNames = (c! as any).options.map((o: any) => o.long);
      expect(flagNames).toContain('--tip');
      expect(flagNames).toContain('--approval-id');
    }
  });

  it('no longer registers a `build` subcommand — use `bb build subscription` instead', () => {
    const build = subscriptionsCommand.commands.find((c) => c.name() === 'build');
    expect(build).toBeUndefined();
  });
});
