// Exports the template circuits for contract deploy scripts.
//   npm run export:templates   ->  contracts/deployments/templates.json
// `--check` fails if the committed file is stale.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compilePolicy } from '../src/lib/circuit/index';
import { TEMPLATES } from '../src/lib/templates';

// Netlist of FAB-Genisis circuit #65, which the committee template reuses on mainnet.
const LIVE_MAJ3 = '0x000000020000030000000200000400000003000004000000050000060000000800000800000009000007';

const target = resolve(dirname(fileURLToPath(import.meta.url)), '../../contracts/deployments/templates.json');

const circuits = TEMPLATES.map((t) => {
  const p = compilePolicy({ inputs: t.inputs.map((i) => i.name), release: t.release, refund: t.refund });
  // Committee reuses the live circuit's exact bytes so testnet mirrors mainnet.
  const netlist = t.fixedCircuit ? LIVE_MAJ3 : p.netlist;
  return { id: t.id, netlist, nIn: p.nIn, nOut: p.nOut };
});
const json = JSON.stringify({ circuits: circuits.map(({ id, nIn, nOut, netlist }) => ({ id, netlist, nIn, nOut })) }, null, 2) + '\n';

if (process.argv.includes('--check')) {
  const current = (() => {
    try {
      return readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    } catch {
      return '';
    }
  })();
  if (current !== json) {
    console.error('contracts/deployments/templates.json is stale: run `npm run export:templates`.');
    process.exit(1);
  }
  console.log('templates.json is up to date');
} else {
  writeFileSync(target, json);
  console.log(`wrote ${target}`);
}
