// Compile a policy to a TapeOut netlist from the command line.
//   npm run netlist -- --inputs client,deadline --release "client | deadline" [--refund "..."] [--table]
import { parseArgs } from 'node:util';
import { keccak256 } from 'viem';
import { compilePolicy, packBits, truthTable } from '../src/lib/circuit/index';

const { values } = parseArgs({
  options: {
    inputs: { type: 'string' },
    release: { type: 'string' },
    refund: { type: 'string' },
    table: { type: 'boolean', default: false },
  },
});
if (!values.inputs || !values.release) {
  console.error('usage: --inputs a,b,c --release "<expr>" [--refund "<expr>"] [--table]');
  process.exit(2);
}
const p = compilePolicy({ inputs: values.inputs.split(','), release: values.release, refund: values.refund });
console.log(JSON.stringify({ nIn: p.nIn, nOut: p.nOut, gates: p.gates.length, netlist: p.netlist, hash: keccak256(p.netlist) }, null, 2));
if (values.table) {
  truthTable(p).forEach((out, r) => console.log(`in=${packBits(Array.from({ length: p.nIn }, (_, k) => ((r >> k) & 1) === 1))} out=${packBits(out)}`));
}
