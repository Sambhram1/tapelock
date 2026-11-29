import { describe, expect, it } from 'vitest';
import { evalExpr, parseExpr } from './circuit';
import { describeRule, holds, negatedInputs } from './describe';
import { CUSTOM_TEMPLATE, TEMPLATES } from './templates';

// The escrow page ticks conditions off with `holds`; it must agree with the real rule on every input.
describe('plain-language rules', () => {
  const rules = [...TEMPLATES, CUSTOM_TEMPLATE].flatMap((t) =>
    [t.release, t.refund].filter((r): r is string => !!r).map((r) => ({ id: t.id, rule: r, names: t.inputs.map((i) => i.name) })),
  );
  rules.push({ id: 'xor/not/const', rule: '(a ^ b) | !(c & 1) | atleast(2, a, !b, c)', names: ['a', 'b', 'c'] });

  it.each(rules)('$id: $rule', ({ rule, names }) => {
    const cond = describeRule(rule)!;
    const expr = parseExpr(rule);
    for (let v = 0; v < 1 << names.length; v++) {
      const env = Object.fromEntries(names.map((n, i) => [n, ((v >> i) & 1) === 1]));
      expect(holds(cond, env)).toBe(evalExpr(expr, env));
    }
  });

  it('reads top-level alternatives as a list', () => {
    const c = describeRule(TEMPLATES[0].release)!;
    expect(c.k).toBe('any');
    expect(c.k === 'any' && c.items.length).toBe(3);
  });

  it('returns null for empty or broken rules', () => {
    expect(describeRule('')).toBeNull();
    expect(describeRule('a &')).toBeNull();
  });

  it('finds the inputs that hold a payout back', () => {
    const byId = (id: string) => TEMPLATES.find((t) => t.id === id)!;
    expect([...negatedInputs(describeRule(byId('milestone').release))]).toEqual(['disputed']);
    expect([...negatedInputs(describeRule(byId('deadline-deposit').release))]).toEqual([]);
  });
});
