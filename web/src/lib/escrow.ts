import type { Address } from 'viem';
import { escrowAbi } from './abi/escrow.generated';
import { errorMessage, publicClient } from './wallet';

export const STATUS = ['None', 'Open', 'Released', 'Refunded'] as const;
export type StatusName = (typeof STATUS)[number];
export const INPUT_KIND = ['approval', 'after'] as const;

export type EscrowInput = { kind: 'approval'; approver: Address } | { kind: 'after'; at: number };

export type EscrowView = {
  id: bigint;
  title: string;
  payer: Address;
  payee: Address;
  token: Address;
  amount: bigint;
  status: StatusName;
  feeBps: number;
  createdAt: number;
  processor: Address;
  circuitId: bigint;
  nIn: number;
  nOut: number;
  netlistHash: `0x${string}`;
  inputs: EscrowInput[];
  bits: number;
  /** What `settle` would do now; null when not open. `error` when the circuit cannot be evaluated. */
  outcome: { release: boolean; refund: boolean } | { error: string } | null;
};

export async function readEscrow(escrow: Address, id: bigint): Promise<EscrowView | null> {
  const [[e, inputs], title, bits] = await Promise.all([
    publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'getEscrow', args: [id] }),
    publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'titleOf', args: [id] }),
    publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'inputBits', args: [id] }),
  ]);
  const status = STATUS[e.status];
  if (status === 'None') return null;
  let outcome: EscrowView['outcome'] = null;
  if (status === 'Open') {
    try {
      const [release, refund] = await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'preview', args: [id] });
      outcome = { release, refund };
    } catch (err) {
      outcome = { error: errorMessage(err) };
    }
  }
  return {
    id,
    title,
    payer: e.payer,
    payee: e.payee,
    token: e.token,
    amount: e.amount,
    status,
    feeBps: e.feeBps,
    createdAt: Number(e.createdAt),
    processor: e.processor,
    circuitId: BigInt(e.circuitId),
    nIn: e.nIn,
    nOut: e.nOut,
    netlistHash: e.netlistHash,
    inputs: inputs.map((i) =>
      INPUT_KIND[i.kind] === 'approval' ? { kind: 'approval', approver: i.approver } : { kind: 'after', at: Number(i.at) },
    ),
    bits: Number(bits),
    outcome,
  };
}

export async function listInvolved(escrow: Address, account: Address): Promise<bigint[]> {
  const count = await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'involvedCount', args: [account] });
  if (count === 0n) return [];
  const limit = 50n;
  const offset = count > limit ? count - limit : 0n; // newest 50
  const ids = await publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'involved', args: [account, offset, limit] });
  return [...ids].reverse();
}
