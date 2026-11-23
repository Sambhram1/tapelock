import { describe, expect, it } from 'vitest';
import { compilePolicy, decodeNetlist, truthTable } from './circuit';
import { analyzePolicy } from './policy';
import { CUSTOM_TEMPLATE, TEMPLATES } from './templates';

// Same bytes as contracts/test (DISPUTE) and live FAB-Genisis circuit #65.
const CONTRACT_TEST_DISPUTE =
  '0x00000002000002000000030000030000000600000700000005000007000000040000040000000900000a000000060000070000000900000a';
const LIVE_MAJ3 = '0x000000020000030000000200000400000003000004000000050000060000000800000800000009000007';

const compile = (t: (typeof TEMPLATES)[number]) =>
  compilePolicy({ inputs: t.inputs.map((i) => i.name), release: t.release, refund: t.refund });

describe('templates', () => {
  it.each([...TEMPLATES, CUSTOM_TEMPLATE])('$id compiles and has no policy errors', (t) => {
    const p = compile(t);
    expect(p.nIn).toBe(t.inputs.length);
    expect(analyzePolicy(p, t.inputs.map((i) => i.label)).errors).toEqual([]);
  });

  it('buyer protection is the circuit exercised by the contract fork tests', () => {
    expect(compile(TEMPLATES.find((t) => t.id === 'buyer-protection')!).netlist).toBe(CONTRACT_TEST_DISPUTE);
  });

  it('the committee template is logically equal to the live circuit it reuses', () => {
    const t = TEMPLATES.find((t) => t.id === 'committee')!;
    expect(t.fixedCircuit?.id).toBe(65n);
    const live = { gates: decodeNetlist(LIVE_MAJ3), nIn: 3, nOut: 1 };
    expect(truthTable(compile(t))).toEqual(truthTable(live));
  });

  it('milestone: auto-release after review unless disputed; arbiter release beats refund', () => {
    const t = TEMPLATES.find((t) => t.id === 'milestone')!;
    const { rows } = analyzePolicy(compile(t), []);
    const row = (bits: Record<string, boolean>) =>
      rows![t.inputs.reduce((r, inp, k) => r | ((bits[inp.name] ? 1 : 0) << k), 0)];
    expect(row({ reviewOver: true }).release).toBe(true);
    expect(row({ reviewOver: true, disputed: true }).release).toBe(false);
    expect(row({ disputed: true, arbiterRefunds: true }).refund).toBe(true);
    expect(row({ arbiterRefunds: true, arbiterPays: true })).toMatchObject({ release: true, refund: false });
  });
});

describe('analyzePolicy', () => {
  it('flags policies that pay out with no signals or never release', () => {
    expect(analyzePolicy(compilePolicy({ inputs: ['a'], release: '!a' }), ['a']).errors[0]).toMatch(/immediately/);
    expect(analyzePolicy(compilePolicy({ inputs: ['a'], release: 'a & !a' }), ['a']).errors[0]).toMatch(/No combination of signals ever releases/);
  });

  it('notes inputs that cannot change the outcome', () => {
    const notes = analyzePolicy(compilePolicy({ inputs: ['a', 'b'], release: 'a' }), ['A', 'B']).notes;
    expect(notes.join(' ')).toMatch(/Never affects the outcome: B/);
  });
});
