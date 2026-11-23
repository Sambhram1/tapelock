import { encodeNetlist, FIRST_INPUT, type Gate } from './netlist';
import { exprVars, parseExpr, type Expr } from './expr';
import type { CircuitDef } from './simulate';

/** Builds a hash-consed, constant-folded NAND DAG. Node ids share the signal numbering of the inputs. */
class NandBuilder {
  // Gate node id = FIRST_INPUT + nIn + index into `gates`.
  readonly gates: { a: number; b: number }[] = [];
  private readonly cache = new Map<string, number>();
  readonly nIn: number;
  constructor(nIn: number) {
    this.nIn = nIn;
  }

  input(k: number): number {
    return FIRST_INPUT + k;
  }

  private gateOf(id: number) {
    const i = id - FIRST_INPUT - this.nIn;
    return i >= 0 ? this.gates[i] : undefined;
  }

  nand(a: number, b: number): number {
    if (a === 0 || b === 0) return 1;
    if (a === 1) return this.not(b);
    if (b === 1) return this.not(a);
    // x NAND !x = 1
    const ga = this.gateOf(a);
    const gb = this.gateOf(b);
    if ((ga && ga.a === ga.b && ga.a === b) || (gb && gb.a === gb.b && gb.a === a)) return 1;
    return this.raw(a, b);
  }

  not(x: number): number {
    if (x === 0) return 1;
    if (x === 1) return 0;
    const g = this.gateOf(x);
    if (g && g.a === g.b) return g.a; // !!y = y
    return this.raw(x, x);
  }

  and(a: number, b: number) {
    return this.not(this.nand(a, b));
  }
  or(a: number, b: number) {
    return this.nand(this.not(a), this.not(b));
  }
  xor(a: number, b: number) {
    const t = this.nand(a, b);
    return this.nand(this.nand(a, t), this.nand(b, t));
  }

  private raw(a: number, b: number): number {
    const [x, y] = a <= b ? [a, b] : [b, a];
    const key = `${x},${y}`;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    this.gates.push({ a: x, b: y });
    const id = FIRST_INPUT + this.nIn + this.gates.length - 1;
    this.cache.set(key, id);
    return id;
  }

  build(e: Expr, vars: Map<string, number>): number {
    switch (e.k) {
      case 'const':
        return e.v ? 1 : 0;
      case 'var': {
        const k = vars.get(e.name);
        if (k === undefined) throw new Error(`unknown input '${e.name}'`);
        return this.input(k);
      }
      case 'not':
        return this.not(this.build(e.x, vars));
      case 'and':
        return this.and(this.build(e.a, vars), this.build(e.b, vars));
      case 'or':
        return this.or(this.build(e.a, vars), this.build(e.b, vars));
      case 'xor':
        return this.xor(this.build(e.a, vars), this.build(e.b, vars));
      case 'atleast': {
        // ge[j] = "at least j of the operands seen so far are true"
        const xs = e.xs.map((x) => this.build(x, vars));
        let ge = [1, ...Array<number>(e.n).fill(0)];
        for (const x of xs) {
          const next = [1];
          for (let j = 1; j <= e.n; j++) next.push(this.or(ge[j], this.and(x, ge[j - 1])));
          ge = next;
        }
        return ge[e.n];
      }
    }
  }

  /** Emits only gates reachable from `outputs`, then guarantees the outputs are the last signals. */
  emit(outputs: number[]): Gate[] {
    const base = FIRST_INPUT + this.nIn;
    const live = new Set<number>();
    const stack = [...outputs];
    while (stack.length) {
      const id = stack.pop()!;
      const g = this.gateOf(id);
      if (!g || live.has(id)) continue;
      live.add(id);
      stack.push(g.a, g.b);
    }
    const order = [...live].sort((x, y) => x - y); // creation order is topological
    const remap = new Map<number, number>();
    const map = (id: number) => (id < base ? id : remap.get(id)!);
    const gates: Gate[] = [];
    for (const id of order) {
      const g = this.gateOf(id)!;
      gates.push({ op: 'nand', a: map(g.a), b: map(g.b) });
      remap.set(id, base + gates.length - 1);
    }
    const lastGates = order.slice(order.length - outputs.length);
    const alreadyLast =
      new Set(outputs).size === outputs.length && outputs.every((o, i) => o >= base && lastGates[i] === o);
    if (alreadyLast) return gates;
    // The tail must hold exactly one gate per output. A gate output is re-emitted as a
    // duplicate NAND; a constant or raw input x becomes NAND(!x, !x), with !x emitted before the tail.
    const tail: Gate[] = outputs.map((o) => {
      const g = this.gateOf(o);
      if (g) return { op: 'nand', a: map(g.a), b: map(g.b) };
      gates.push({ op: 'nand', a: o, b: o });
      const negated = base + gates.length - 1;
      return { op: 'nand', a: negated, b: negated };
    });
    return [...gates, ...tail];
  }
}

export const MAX_POLICY_INPUTS = 32;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set(['and', 'or', 'xor', 'not', 'atleast']);

export type PolicySpec = {
  /** Ordered input names; input k becomes circuit input bit k. */
  inputs: string[];
  /** Output 0: release funds to the payee. */
  release: string;
  /** Optional output 1: refund the payer. */
  refund?: string;
};

export type CompiledPolicy = CircuitDef & { netlist: `0x${string}` };

export function compilePolicy(spec: PolicySpec): CompiledPolicy {
  const { inputs } = spec;
  if (inputs.length === 0) throw new Error('a policy needs at least one input');
  if (inputs.length > MAX_POLICY_INPUTS) throw new Error(`at most ${MAX_POLICY_INPUTS} inputs`);
  const vars = new Map<string, number>();
  inputs.forEach((name, k) => {
    if (!IDENT.test(name) || RESERVED.has(name.toLowerCase())) throw new Error(`invalid input name '${name}'`);
    if (vars.has(name)) throw new Error(`duplicate input '${name}'`);
    vars.set(name, k);
  });
  const exprs = [spec.release, ...(spec.refund?.trim() ? [spec.refund] : [])].map((s) => parseExpr(s));
  for (const e of exprs)
    for (const v of exprVars(e)) if (!vars.has(v)) throw new Error(`unknown input '${v}' (declared: ${inputs.join(', ')})`);
  const b = new NandBuilder(inputs.length);
  const outs = exprs.map((e) => b.build(e, vars));
  const gates = b.emit(outs);
  return { gates, nIn: inputs.length, nOut: outs.length, netlist: encodeNetlist(gates) };
}
