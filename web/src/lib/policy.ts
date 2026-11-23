import { encodeAbiParameters, keccak256, parseEventLogs, zeroAddress, type Address, type Hex } from 'viem';
import { escrowAbi } from './abi/escrow.generated';
import { erc20Abi, processorAbi, transistorsAbi } from './abi/tapeout';
import {
  countGates,
  decodeNetlist,
  refKey,
  truthTable,
  type CircuitDef,
  type CompiledPolicy,
} from './circuit';
import { NET } from '../config';
import { confirm, publicClient, type Wallet } from './wallet';

export type CircuitRef = { processor: Address; id: bigint };

// ------------------------------------------------------------------ analysis

export type PolicyRow = { inputs: boolean[]; release: boolean; refund: boolean };

export type PolicyAnalysis = {
  rows: PolicyRow[] | null; // null when too many inputs to enumerate
  errors: string[];
  notes: string[];
};

export const MAX_TABLE_INPUTS = 10;

/** Enumerates the policy and flags outcomes that would surprise the parties. */
export function analyzePolicy(def: CircuitDef, inputLabels: string[]): PolicyAnalysis {
  const errors: string[] = [];
  const notes: string[] = [];
  if (def.nIn > MAX_TABLE_INPUTS) {
    notes.push(`Too many inputs (${def.nIn}) to list every combination; reachability was not checked.`);
    return { rows: null, errors, notes };
  }
  const outputs = truthTable(def);
  // Mirrors TapeLockEscrow.preview: output 0 releases; output 1 refunds only if output 0 is off.
  const rows = outputs.map((out, r) => ({
    inputs: Array.from({ length: def.nIn }, (_, k) => ((r >> k) & 1) === 1),
    release: out[0],
    refund: def.nOut === 2 && out[1] && !out[0],
  }));
  if (!rows.some((r) => r.release)) errors.push('No combination of signals ever releases the funds.');
  if (rows[0].release) errors.push('Funds release immediately, before anyone signals anything.');
  if (rows[0].refund) errors.push('Funds refund immediately, before anyone signals anything.');
  if (def.nOut === 1) notes.push('No automatic refund path: only the payee can return funds (voluntary refund).');
  else if (!rows.some((r) => r.refund)) notes.push('The refund output never takes effect (release always wins, or it is constant 0).');
  const both = outputs.filter((o) => def.nOut === 2 && o[0] && o[1]).length;
  if (both) notes.push(`${both} combination(s) set both outputs; release takes precedence there.`);
  const unused = inputLabels.filter((_, k) =>
    rows.every((r, i) => r.release === rows[i ^ (1 << k)].release && r.refund === rows[i ^ (1 << k)].refund),
  );
  if (unused.length) notes.push(`Never affects the outcome: ${unused.join(', ')}.`);
  return { rows, errors, notes };
}

// ------------------------------------------------------------------ onchain circuits

/** Loads a circuit and everything it REFs, so it can be simulated locally. */
export async function loadCircuit(ref: CircuitRef): Promise<{ def: CircuitDef; netlist: Hex; resolve: (cpu: string, id: bigint) => CircuitDef | undefined }> {
  const cache = new Map<string, CircuitDef>();
  async function load(processor: Address, id: bigint, depth: number): Promise<CircuitDef> {
    const key = refKey(processor, id);
    const hit = cache.get(key);
    if (hit) return hit;
    if (depth > 16) throw new Error('REF depth limit exceeded');
    const [info, netlist] = await Promise.all([
      publicClient.readContract({ address: processor, abi: processorAbi, functionName: 'circuitInfo', args: [id] }),
      publicClient.readContract({ address: processor, abi: processorAbi, functionName: 'netlist', args: [id] }),
    ]);
    const def: CircuitDef = { gates: decodeNetlist(netlist), nIn: Number(info[0]), nOut: Number(info[1]) };
    cache.set(key, def);
    for (const g of def.gates) if (g.op === 'ref') await load(g.cpu, g.id, depth + 1);
    return def;
  }
  const def = await load(ref.processor, ref.id, 0);
  const netlist = await publicClient.readContract({ address: ref.processor, abi: processorAbi, functionName: 'netlist', args: [ref.id] });
  return { def, netlist, resolve: (cpu, id) => cache.get(refKey(cpu, id)) };
}

/** True if the onchain circuit computes exactly the same outputs as the compiled policy on every input. */
export async function circuitImplements(ref: CircuitRef, policy: CompiledPolicy): Promise<boolean> {
  const { def, resolve } = await loadCircuit(ref);
  if (def.nIn !== policy.nIn || def.nOut !== policy.nOut) return false;
  return JSON.stringify(truthTable(def, resolve)) === JSON.stringify(truthTable(policy));
}

export function policyKey(policy: CompiledPolicy): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'uint256' }, { type: 'uint256' }],
      [keccak256(policy.netlist), BigInt(policy.nIn), BigInt(policy.nOut)],
    ),
  );
}

export async function findRegisteredCircuit(escrow: Address, policy: CompiledPolicy): Promise<CircuitRef | null> {
  const [processor, id] = await publicClient.readContract({
    address: escrow,
    abi: escrowAbi,
    functionName: 'circuitOf',
    args: [policyKey(policy)],
  });
  return processor === zeroAddress ? null : { processor, id: BigInt(id) };
}

// ------------------------------------------------------------------ tape-out

/** BEM-priced transistor purchase; null where the processor charges no transistors (testnet stand-in). */
export type TransistorCost = {
  transistors: Address;
  bem: Address;
  bemCost: bigint;
  bemBalance: bigint;
  bemAllowance: bigint;
  nandSupplyLeft: bigint;
};

export type TapeOutQuote = {
  processor: Address;
  nands: number;
  latches: number;
  okbFee: bigint;
  okbBalance: bigint;
  transistorCost: TransistorCost | null;
};

async function quoteTransistors(processor: Address, nands: number, account: Address): Promise<TransistorCost> {
  const transistors = await publicClient.readContract({ address: processor, abi: processorAbi, functionName: 'transistorsContract' });
  const read = <F extends 'mintPrice' | 'protocolFee' | 'BEM' | 'minted' | 'supplyCap'>(functionName: F) =>
    publicClient.readContract({ address: transistors, abi: transistorsAbi, functionName });
  const [mintPrice, protocolFee, bem, minted, supplyCap] = await Promise.all([
    read('mintPrice'),
    read('protocolFee'),
    read('BEM'),
    read('minted'),
    read('supplyCap'),
  ]);
  const [bemBalance, bemAllowance] = await Promise.all([
    publicClient.readContract({ address: bem, abi: erc20Abi, functionName: 'balanceOf', args: [account] }),
    publicClient.readContract({ address: bem, abi: erc20Abi, functionName: 'allowance', args: [account, transistors] }),
  ]);
  return { transistors, bem, bemCost: mintPrice * BigInt(nands) + protocolFee, bemBalance, bemAllowance, nandSupplyLeft: supplyCap - minted };
}

export async function quoteTapeOut(processor: Address, policy: CompiledPolicy, account: Address): Promise<TapeOutQuote> {
  const { nand, latch } = countGates(policy.gates);
  const [okbFee, okbBalance, transistorCost] = await Promise.all([
    publicClient.readContract({ address: processor, abi: processorAbi, functionName: 'TAPEOUT_FEE' }),
    publicClient.getBalance({ address: account }),
    NET.transistors ? quoteTransistors(processor, nand, account) : Promise.resolve(null),
  ]);
  return { processor, nands: nand, latches: latch, okbFee, okbBalance, transistorCost };
}

export function canAffordTapeOut(q: TapeOutQuote): boolean {
  return q.okbBalance >= q.okbFee && (!q.transistorCost || q.transistorCost.bemBalance >= q.transistorCost.bemCost);
}

export type TapeOutStep = 'approve-bem' | 'mint-transistors' | 'tapeout' | 'register';

export const TAPEOUT_STEP_LABEL: Record<TapeOutStep, string> = {
  'approve-bem': '1/4 Approving BEM for transistors…',
  'mint-transistors': '2/4 Minting NAND transistors…',
  tapeout: '3/4 Taping out the circuit…',
  register: '4/4 Indexing the circuit for reuse…',
};

/**
 * approve BEM → mint NAND transistors → tape out (burns them, pays the OKB fee) → index the
 * circuit in the escrow registry so every later user of this policy reuses it.
 */
export async function tapeOutPolicy(
  wallet: Wallet,
  escrow: Address,
  policy: CompiledPolicy,
  quote: TapeOutQuote,
  onStep: (s: TapeOutStep) => void,
): Promise<CircuitRef> {
  const account = wallet.address;
  const base = { account, chain: wallet.client.chain } as const;
  if (quote.latches) throw new Error('Policies are stateless; latches are not supported.');
  if (!canAffordTapeOut(quote)) throw new Error('Not enough BEM/OKB for this tape-out.');

  const cost = quote.transistorCost;
  if (cost) {
    const held = await publicClient.readContract({ address: cost.transistors, abi: transistorsAbi, functionName: 'balanceOf', args: [account, 0n] });
    const toMint = held >= BigInt(quote.nands) ? 0n : BigInt(quote.nands) - held;
    if (toMint > 0n) {
      if (cost.bemAllowance < cost.bemCost) {
        onStep('approve-bem');
        await confirm(await wallet.client.writeContract({ ...base, address: cost.bem, abi: erc20Abi, functionName: 'approve', args: [cost.transistors, cost.bemCost] }));
      }
      onStep('mint-transistors');
      await confirm(await wallet.client.writeContract({ ...base, address: cost.transistors, abi: transistorsAbi, functionName: 'mint', args: [0n, toMint] }));
    }
  }

  onStep('tapeout');
  const receipt = await confirm(
    await wallet.client.writeContract({
      ...base,
      address: quote.processor,
      abi: processorAbi,
      functionName: 'tapeout',
      args: [policy.netlist, policy.nIn, policy.nOut],
      value: quote.okbFee,
    }),
  );
  const minted = parseEventLogs({ abi: processorAbi, eventName: 'Transfer', logs: receipt.logs }).find(
    (l) => l.address.toLowerCase() === quote.processor.toLowerCase() && l.args.from === zeroAddress,
  );
  if (!minted) throw new Error('Tape-out succeeded but no circuit id was found in the receipt.');
  const ref = { processor: quote.processor, id: minted.args.tokenId };

  onStep('register');
  await confirm(await wallet.client.writeContract({ ...base, address: escrow, abi: escrowAbi, functionName: 'registerCircuit', args: [ref.processor, ref.id] }));
  return ref;
}
