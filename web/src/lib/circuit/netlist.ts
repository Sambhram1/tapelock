// TapeOut netlist format (TAP-02), verified against live X Layer circuits:
// a header-less byte string of records, integers big-endian.
//   0x00 NAND  a:u24 b:u24                                   (7 bytes)
//   0x01 LATCH d:u24                                         (4 bytes)
//   0x02 REF   cpu:20B id:u64 nIns:u8 nOuts:u8 ins:u24*nIns  (31 + 3*nIns bytes)
// Signal 0 is constant 0, signal 1 is constant 1, inputs start at signal 2,
// every NAND/LATCH adds one signal, a REF adds nOuts signals, and the
// circuit outputs are the last nOut signals. Input/output bits are packed LSB-first.

export type Gate =
  | { op: 'nand'; a: number; b: number }
  | { op: 'latch'; d: number }
  | { op: 'ref'; cpu: `0x${string}`; id: bigint; ins: number[]; nOuts: number };

export const FIRST_INPUT = 2;
const MAX_U24 = 0xffffff;

export class NetlistError extends Error {}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) throw new NetlistError('invalid hex');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(bytes: Uint8Array): `0x${string}` {
  let s = '0x';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s as `0x${string}`;
}

function u24(bytes: Uint8Array, at: number): number {
  return (bytes[at] << 16) | (bytes[at + 1] << 8) | bytes[at + 2];
}

export function decodeNetlist(input: Uint8Array | string): Gate[] {
  const bytes = typeof input === 'string' ? hexToBytes(input) : input;
  const gates: Gate[] = [];
  let i = 0;
  while (i < bytes.length) {
    const op = bytes[i];
    if (op === 0x00) {
      if (i + 7 > bytes.length) throw new NetlistError(`truncated NAND at byte ${i}`);
      gates.push({ op: 'nand', a: u24(bytes, i + 1), b: u24(bytes, i + 4) });
      i += 7;
    } else if (op === 0x01) {
      if (i + 4 > bytes.length) throw new NetlistError(`truncated LATCH at byte ${i}`);
      gates.push({ op: 'latch', d: u24(bytes, i + 1) });
      i += 4;
    } else if (op === 0x02) {
      if (i + 31 > bytes.length) throw new NetlistError(`truncated REF at byte ${i}`);
      const cpu = bytesToHex(bytes.slice(i + 1, i + 21));
      let id = 0n;
      for (let k = 0; k < 8; k++) id = (id << 8n) | BigInt(bytes[i + 21 + k]);
      const nIns = bytes[i + 29];
      const nOuts = bytes[i + 30];
      if (i + 31 + 3 * nIns > bytes.length) throw new NetlistError(`truncated REF inputs at byte ${i}`);
      const ins: number[] = [];
      for (let k = 0; k < nIns; k++) ins.push(u24(bytes, i + 31 + 3 * k));
      gates.push({ op: 'ref', cpu, id, ins, nOuts });
      i += 31 + 3 * nIns;
    } else {
      throw new NetlistError(`unknown opcode 0x${op.toString(16)} at byte ${i}`);
    }
  }
  return gates;
}

export function encodeNetlist(gates: Gate[]): `0x${string}` {
  const out: number[] = [];
  const push24 = (v: number) => {
    if (!Number.isInteger(v) || v < 0 || v > MAX_U24) throw new NetlistError(`signal ${v} out of u24 range`);
    out.push((v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
  };
  for (const g of gates) {
    if (g.op === 'nand') {
      out.push(0x00);
      push24(g.a);
      push24(g.b);
    } else if (g.op === 'latch') {
      out.push(0x01);
      push24(g.d);
    } else {
      out.push(0x02, ...hexToBytes(g.cpu));
      for (let k = 7; k >= 0; k--) out.push(Number((g.id >> BigInt(8 * k)) & 0xffn));
      out.push(g.ins.length, g.nOuts);
      g.ins.forEach(push24);
    }
  }
  return bytesToHex(Uint8Array.from(out));
}

/** Pack bits LSB-first: bit k lives in byte k>>3 at position k&7. */
export function packBits(bits: boolean[]): `0x${string}` {
  const bytes = new Uint8Array(Math.max(1, Math.ceil(bits.length / 8)));
  bits.forEach((b, k) => {
    if (b) bytes[k >> 3] |= 1 << (k & 7);
  });
  return bytesToHex(bytes);
}

/** Unpack `n` bits LSB-first; missing bytes read as zero (matches onchain eval). */
export function unpackBits(data: Uint8Array | string, n: number): boolean[] {
  const bytes = typeof data === 'string' ? hexToBytes(data) : data;
  return Array.from({ length: n }, (_, k) => ((bytes[k >> 3] ?? 0) >> (k & 7)) % 2 === 1);
}

export function countGates(gates: Gate[]): { nand: number; latch: number; ref: number } {
  const c = { nand: 0, latch: 0, ref: 0 };
  for (const g of gates) c[g.op]++;
  return c;
}
