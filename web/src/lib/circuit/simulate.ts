import { FIRST_INPUT, NetlistError, type Gate } from './netlist';

export type CircuitDef = { gates: Gate[]; nIn: number; nOut: number };

/** Resolves a REF target to its definition; keys are `${cpu.toLowerCase()}:${id}`. */
export type RefResolver = (cpu: string, id: bigint) => CircuitDef | undefined;

export const refKey = (cpu: string, id: bigint) => `${cpu.toLowerCase()}:${id}`;

const MAX_REF_DEPTH = 16;

/**
 * Stateless evaluation, equivalent to the processor's `eval(id, inputs)`.
 * Throws on LATCH (the chain reverts with "has latch: use step") and on
 * malformed wiring, so a passing simulation means the chain would accept it.
 */
export function simulate(def: CircuitDef, inputs: boolean[], resolve?: RefResolver, depth = 0): boolean[] {
  if (depth > MAX_REF_DEPTH) throw new NetlistError('REF depth limit exceeded');
  if (inputs.length !== def.nIn) throw new NetlistError(`expected ${def.nIn} inputs, got ${inputs.length}`);
  const sig: boolean[] = [false, true, ...inputs];
  const read = (k: number) => {
    if (k >= sig.length) throw new NetlistError(`signal ${k} referenced before it exists`);
    return sig[k];
  };
  for (const g of def.gates) {
    if (g.op === 'nand') sig.push(!(read(g.a) && read(g.b)));
    else if (g.op === 'latch') throw new NetlistError('has latch: use step');
    else {
      const target = resolve?.(g.cpu, g.id);
      if (!target) throw new NetlistError(`unresolved REF ${refKey(g.cpu, g.id)}`);
      if (target.nIn !== g.ins.length || target.nOut !== g.nOuts) throw new NetlistError('REF arity mismatch');
      sig.push(...simulate(target, g.ins.map(read), resolve, depth + 1));
    }
  }
  if (sig.length - FIRST_INPUT - def.nIn < def.nOut) throw new NetlistError('fewer gate signals than outputs');
  return sig.slice(sig.length - def.nOut);
}

/** All 2^nIn rows; row index r encodes input k as bit k of r. Capped to keep the UI responsive. */
export function truthTable(def: CircuitDef, resolve?: RefResolver, maxInputs = 12): boolean[][] {
  if (def.nIn > maxInputs) throw new NetlistError(`truth table limited to ${maxInputs} inputs`);
  const rows: boolean[][] = [];
  for (let r = 0; r < 1 << def.nIn; r++) {
    const ins = Array.from({ length: def.nIn }, (_, k) => ((r >> k) & 1) === 1);
    rows.push(simulate(def, ins, resolve));
  }
  return rows;
}
