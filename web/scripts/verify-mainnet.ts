// Checks the X Layer mainnet deployment the app relies on: for every template, the circuit the app
// will use (escrow registry lookup by policy key, or the fixed committee circuit) exists, is
// stateless, and its onchain `eval` agrees with the template's policy expressions on every input.
//   npm run verify:mainnet             (read-only)
//   npm run verify:mainnet -- --write  (also records the circuits in contracts/deployments/xlayer-mainnet.json)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, getAddress, http, keccak256, type Address } from 'viem';
import { xLayer } from 'viem/chains';
import { escrowAbi } from '../src/lib/abi/escrow.generated';
import { processorAbi } from '../src/lib/abi/tapeout';
import { compilePolicy, evalExpr, packBits, parseExpr, unpackBits } from '../src/lib/circuit/index';
import { TEMPLATES } from '../src/lib/templates';

const recordPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../contracts/deployments/xlayer-mainnet.json');
const record = JSON.parse(readFileSync(recordPath, 'utf8'));
const escrow = getAddress(record.escrow);
const client = createPublicClient({
  chain: xLayer,
  transport: http(process.env.RPC_URL ?? 'https://rpc.xlayer.tech', { retryCount: 6, retryDelay: 2000, timeout: 30_000 }),
});

const rows: { template: string; processor: Address; id: string; gates: number; inputs: number }[] = [];
let failed = false;

for (const t of TEMPLATES) {
  const names = t.inputs.map((i) => i.name);
  const policy = compilePolicy({ inputs: names, release: t.release, refund: t.refund });
  let ref: { processor: Address; id: bigint };
  if (t.fixedCircuit) {
    ref = t.fixedCircuit;
  } else {
    const key = await client.readContract({
      address: escrow,
      abi: escrowAbi,
      functionName: 'policyKey',
      args: [keccak256(policy.netlist), BigInt(policy.nIn), BigInt(policy.nOut)],
    });
    const [processor, id] = await client.readContract({ address: escrow, abi: escrowAbi, functionName: 'circuitOf', args: [key] });
    if (processor === '0x0000000000000000000000000000000000000000') {
      console.error(`✗ ${t.id}: no circuit registered for this policy`);
      failed = true;
      continue;
    }
    ref = { processor, id };
  }

  const [nIn, nOut, nLatch, nGates] = await client.readContract({
    address: ref.processor,
    abi: processorAbi,
    functionName: 'circuitInfo',
    args: [ref.id],
  });
  if (Number(nIn) !== names.length || nLatch !== 0n || Number(nOut) !== (t.refund ? 2 : 1)) {
    console.error(`✗ ${t.id}: circuit shape (${nIn} in, ${nOut} out, ${nLatch} latches) does not fit the template`);
    failed = true;
    continue;
  }

  const release = parseExpr(t.release);
  const refund = t.refund ? parseExpr(t.refund) : undefined;
  for (let v = 0; v < 1 << names.length; v++) {
    const bits = names.map((_, i) => ((v >> i) & 1) === 1);
    const env = Object.fromEntries(names.map((n, i) => [n, bits[i]]));
    const out = unpackBits(
      await client.readContract({ address: ref.processor, abi: processorAbi, functionName: 'eval', args: [ref.id, packBits(bits)] }),
      Number(nOut),
    );
    const want = [evalExpr(release, env), ...(refund ? [evalExpr(refund, env)] : [])];
    if (out.some((b, i) => b !== want[i])) {
      console.error(`✗ ${t.id}: inputs ${JSON.stringify(env)} gave ${JSON.stringify(out)}, policy says ${JSON.stringify(want)}`);
      failed = true;
      break;
    }
  }
  rows.push({ template: t.id, processor: ref.processor, id: ref.id.toString(), gates: Number(nGates), inputs: names.length });
}

console.table(rows);
if (failed) process.exit(1);
console.log(`all ${rows.length} templates match their circuits on every input`);

if (process.argv.includes('--write')) {
  record.templateCircuits = Object.fromEntries(rows.map((r) => [r.template, { processor: r.processor.toLowerCase(), id: Number(r.id) }]));
  writeFileSync(recordPath, JSON.stringify(record, null, 2) + '\n');
  console.log(`recorded in ${recordPath}`);
}
