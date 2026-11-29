// Turns a policy expression into a plain-language condition tree for display:
//   accepted | arbiterPays | (reviewOver & !disputed)
// becomes "any of: [Client accepts] / [Arbiter rules for the freelancer] / [Review window ends AND the client has not disputed]".
import { parseExpr, type Expr } from './circuit';

export type Condition =
  | { k: 'always' | 'never' }
  | { k: 'input'; name: string; negated: boolean }
  | { k: 'all' | 'any'; items: Condition[] }
  | { k: 'atleast'; n: number; items: Condition[] }
  | { k: 'not'; item: Condition };

function flatten(e: Expr, op: 'and' | 'or'): Expr[] {
  return e.k === op ? [...flatten(e.a, op), ...flatten(e.b, op)] : [e];
}

export function toCondition(e: Expr): Condition {
  switch (e.k) {
    case 'const':
      return { k: e.v ? 'always' : 'never' };
    case 'var':
      return { k: 'input', name: e.name, negated: false };
    case 'not':
      return e.x.k === 'var' ? { k: 'input', name: e.x.name, negated: true } : { k: 'not', item: toCondition(e.x) };
    case 'and':
      return { k: 'all', items: flatten(e, 'and').map(toCondition) };
    case 'or':
      return { k: 'any', items: flatten(e, 'or').map(toCondition) };
    case 'xor':
      // Rare in payment rules; spell it out as "exactly one of".
      return { k: 'atleast', n: -1, items: [toCondition(e.a), toCondition(e.b)] };
    case 'atleast':
      return { k: 'atleast', n: e.n, items: e.xs.map(toCondition) };
  }
}

/** Parses and describes a rule; `null` for an empty or unparsable rule. */
export function describeRule(src: string | undefined): Condition | null {
  if (!src?.trim()) return null;
  try {
    return toCondition(parseExpr(src));
  } catch {
    return null;
  }
}

/** Whether a condition currently holds, given the live input bits. */
export function holds(c: Condition, state: Record<string, boolean>): boolean {
  switch (c.k) {
    case 'always':
      return true;
    case 'never':
      return false;
    case 'input':
      return (state[c.name] ?? false) !== c.negated;
    case 'all':
      return c.items.every((x) => holds(x, state));
    case 'any':
      return c.items.some((x) => holds(x, state));
    case 'atleast': {
      const n = c.items.filter((x) => holds(x, state)).length;
      return c.n === -1 ? n === 1 : n >= c.n;
    }
    case 'not':
      return !holds(c.item, state);
  }
}

/** Inputs the condition needs to be false (e.g. "disputed" in "reviewOver & !disputed"). */
export function negatedInputs(c: Condition | null, into = new Set<string>()): Set<string> {
  if (!c) return into;
  if (c.k === 'input') {
    if (c.negated) into.add(c.name);
  } else if (c.k === 'all' || c.k === 'any' || c.k === 'atleast') c.items.forEach((x) => negatedInputs(x, into));
  else if (c.k === 'not') negatedInputs(c.item, into);
  return into;
}
