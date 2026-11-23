import { describe, expect, it } from 'vitest';
import {
  compilePolicy,
  decodeNetlist,
  encodeNetlist,
  evalExpr,
  parseExpr,
  packBits,
  simulate,
  truthTable,
  unpackBits,
  type Expr,
} from './index';

// Netlists returned by netlist(id) on X Layer processor 0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6.
const LIVE = {
  nand2: { netlist: '0x000000020000030000000400000400000005000005', nIn: 2, nOut: 1 }, // circuit 1
  aNotB_aAndB: { netlist: '0x00000002000003000000020000040000000500000500000004000004', nIn: 2, nOut: 2 }, // circuit 500
  maj3: {
    netlist: '0x000000020000030000000200000400000003000004000000050000060000000800000800000009000007',
    nIn: 3,
    nOut: 1,
  }, // circuit 65
};

function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}

function randomExpr(r: () => number, vars: string[], depth: number): Expr {
  const x = r();
  if (depth === 0 || x < 0.2) {
    if (r() < 0.08) return { k: 'const', v: r() < 0.5 };
    return { k: 'var', name: vars[Math.floor(r() * vars.length)] };
  }
  if (x < 0.35) return { k: 'not', x: randomExpr(r, vars, depth - 1) };
  if (x < 0.85) {
    const k = (['and', 'or', 'xor'] as const)[Math.floor(r() * 3)];
    return { k, a: randomExpr(r, vars, depth - 1), b: randomExpr(r, vars, depth - 1) };
  }
  const xs = Array.from({ length: 1 + Math.floor(r() * 4) }, () => randomExpr(r, vars, depth - 1));
  return { k: 'atleast', n: Math.floor(r() * (xs.length + 1)), xs };
}

function show(e: Expr): string {
  switch (e.k) {
    case 'const':
      return e.v ? '1' : '0';
    case 'var':
      return e.name;
    case 'not':
      return `!(${show(e.x)})`;
    case 'and':
      return `(${show(e.a)} & ${show(e.b)})`;
    case 'or':
      return `(${show(e.a)} | ${show(e.b)})`;
    case 'xor':
      return `(${show(e.a)} ^ ${show(e.b)})`;
    case 'atleast':
      return `atleast(${e.n}, ${e.xs.map(show).join(', ')})`;
  }
}

describe('netlist codec', () => {
  it('matches live circuit semantics', () => {
    expect(truthTable({ ...LIVE.nand2, gates: decodeNetlist(LIVE.nand2.netlist) }).map((o) => o[0])).toEqual([
      true,
      true,
      true,
      false,
    ]);
    // circuit 500 onchain eval for inputs 0..3 returned 0x00, 0x01, 0x00, 0x02
    const t500 = truthTable({ ...LIVE.aNotB_aAndB, gates: decodeNetlist(LIVE.aNotB_aAndB.netlist) });
    expect(t500.map((o) => packBits(o))).toEqual(['0x00', '0x01', '0x00', '0x02']);
  });

  it('round-trips NAND, LATCH and REF records', () => {
    const hex = encodeNetlist([
      { op: 'nand', a: 2, b: 3 },
      { op: 'latch', d: 4 },
      { op: 'ref', cpu: '0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6', id: 65n, ins: [2, 3, 4], nOuts: 1 },
    ]);
    expect(encodeNetlist(decodeNetlist(hex))).toBe(hex);
  });

  it('rejects truncated records and unknown opcodes', () => {
    expect(() => decodeNetlist('0x000000020000')).toThrow(/truncated/);
    expect(() => decodeNetlist('0x07')).toThrow(/unknown opcode/);
  });

  it('packs bits LSB-first and reads short data as zeros like onchain eval', () => {
    expect(packBits([true, false, true])).toBe('0x05');
    expect(packBits(Array.from({ length: 9 }, (_, k) => k === 8))).toBe('0x0001');
    expect(unpackBits('0x01', 10)).toEqual([true, ...Array(9).fill(false)]);
  });
});

describe('simulate', () => {
  it('refuses latches and forward references', () => {
    expect(() => simulate({ gates: decodeNetlist('0x01000002'), nIn: 1, nOut: 1 }, [true])).toThrow(/latch/);
    expect(() => simulate({ gates: [{ op: 'nand', a: 9, b: 2 }], nIn: 1, nOut: 1 }, [true])).toThrow(
      /before it exists/,
    );
  });

  it('evaluates REF through a resolver', () => {
    const maj = compilePolicy({ inputs: ['a', 'b', 'c'], release: 'atleast(2, a, b, c)' });
    const outer = {
      gates: [
        {
          op: 'ref' as const,
          cpu: '0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6' as const,
          id: 65n,
          ins: [2, 3, 4],
          nOuts: 1,
        },
      ],
      nIn: 3,
      nOut: 1,
    };
    expect(truthTable(outer, () => maj)).toEqual(truthTable(maj));
  });
});

describe('compilePolicy', () => {
  it('compiles 2-of-3 approval to the same function as the live majority circuit', () => {
    const p = compilePolicy({ inputs: ['a', 'b', 'c'], release: 'atleast(2, a, b, c)' });
    const live = { ...LIVE.maj3, gates: decodeNetlist(LIVE.maj3.netlist) };
    expect(truthTable(p)).toEqual([0, 0, 0, 1, 0, 1, 1, 1].map((v) => [v === 1]));
    expect(truthTable(p)).toEqual(truthTable(live));
  });

  it('places outputs as the last signals, in order', () => {
    const p = compilePolicy({ inputs: ['client', 'deadline'], release: 'client', refund: 'deadline & !client' });
    expect(p.nOut).toBe(2);
    for (let r = 0; r < 4; r++) {
      const [client, deadline] = [(r & 1) === 1, (r & 2) === 2];
      expect(simulate(p, [client, deadline])).toEqual([client, deadline && !client]);
    }
  });

  it('handles constant and pass-through outputs', () => {
    expect(truthTable(compilePolicy({ inputs: ['a'], release: '1', refund: 'a' }))).toEqual([
      [true, false],
      [true, true],
    ]);
  });

  it('agrees with the reference evaluator on 400 random policies', () => {
    const r = rng(7);
    const vars = ['a', 'b', 'c', 'd', 'e'];
    for (let i = 0; i < 400; i++) {
      const rel = randomExpr(r, vars, 4);
      const ref = randomExpr(r, vars, 3);
      const p = compilePolicy({ inputs: vars, release: show(rel), refund: show(ref) });
      p.gates.forEach((g, gi) => {
        if (g.op === 'nand') expect(Math.max(g.a, g.b)).toBeLessThan(2 + vars.length + gi);
      });
      for (let row = 0; row < 32; row++) {
        const env = Object.fromEntries(vars.map((v, k) => [v, ((row >> k) & 1) === 1]));
        const got = simulate(
          p,
          vars.map((v) => env[v]),
        );
        expect(got, `${show(rel)} / ${show(ref)} row ${row}`).toEqual([evalExpr(rel, env), evalExpr(ref, env)]);
      }
      expect(decodeNetlist(p.netlist)).toEqual(p.gates);
    }
  });

  it('parses keyword and C-style operators', () => {
    const env = { a: true, b: false };
    expect(evalExpr(parseExpr('a and not b'), env)).toBe(true);
    expect(evalExpr(parseExpr('a && b || !b'), env)).toBe(true);
  });

  it('reports useful errors', () => {
    expect(() => compilePolicy({ inputs: ['a'], release: 'a & b' })).toThrow(/unknown input 'b'/);
    expect(() => compilePolicy({ inputs: ['a', 'a'], release: 'a' })).toThrow(/duplicate/);
    expect(() => compilePolicy({ inputs: ['a'], release: 'a &' })).toThrow(/unexpected end/);
    expect(() => compilePolicy({ inputs: ['a'], release: 'atleast(3, a)' })).toThrow(/only 1 operands/);
  });
});
