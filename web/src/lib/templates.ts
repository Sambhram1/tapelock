import type { Address } from 'viem';
import { NET } from '../config';

export type Role = 'payer' | 'payee' | 'arbiter' | 'custom';

export type InputSpec =
  | { name: string; label: string; kind: 'approval'; role: Role }
  | { name: string; label: string; kind: 'after'; defaultDays: number };

export type Template = {
  id: string;
  title: string;
  /** Who it is for, in one line. */
  audience: string;
  summary: string;
  inputs: InputSpec[];
  release: string;
  refund?: string;
  /** Use an existing ecosystem circuit instead of compiling the policy. Must be logically equal (checked in tests). */
  fixedCircuit?: { processor: Address; id: bigint; credit: string };
};

export const TEMPLATES: Template[] = [
  {
    id: 'milestone',
    title: 'Milestone with auto-release',
    audience: 'Freelancers, agencies and their clients',
    summary:
      'Client accepts, or the review window ends without a dispute → paid. A dispute freezes auto-release until the arbiter rules.',
    inputs: [
      { name: 'accepted', label: 'Client accepts the work', kind: 'approval', role: 'payer' },
      { name: 'disputed', label: 'Client raises a dispute', kind: 'approval', role: 'payer' },
      { name: 'reviewOver', label: 'Review window ends', kind: 'after', defaultDays: 7 },
      { name: 'arbiterPays', label: 'Arbiter rules for the freelancer', kind: 'approval', role: 'arbiter' },
      { name: 'arbiterRefunds', label: 'Arbiter rules for the client', kind: 'approval', role: 'arbiter' },
    ],
    release: 'accepted | arbiterPays | (reviewOver & !disputed)',
    refund: 'arbiterRefunds & !arbiterPays',
  },
  {
    id: 'buyer-protection',
    title: 'Buyer protection',
    audience: 'P2P and social-commerce sellers, OTC desks',
    summary:
      'Buyer confirms delivery → seller paid. Seller can cancel → refund. If they disagree, the arbiter decides (a release ruling beats a refund ruling).',
    inputs: [
      { name: 'buyerConfirms', label: 'Buyer confirms delivery', kind: 'approval', role: 'payer' },
      { name: 'arbiterPays', label: 'Arbiter rules for the seller', kind: 'approval', role: 'arbiter' },
      { name: 'sellerCancels', label: 'Seller cancels the order', kind: 'approval', role: 'payee' },
      { name: 'arbiterRefunds', label: 'Arbiter rules for the buyer', kind: 'approval', role: 'arbiter' },
    ],
    release: 'buyerConfirms | arbiterPays',
    refund: 'sellerCancels | (arbiterRefunds & !arbiterPays)',
  },
  {
    id: 'deadline-deposit',
    title: 'Deliver-by-deadline deposit',
    audience: 'Pre-orders, deposits, bounties with a due date',
    summary: 'Payer confirms → released. Not confirmed by the deadline → anyone can trigger the refund.',
    inputs: [
      { name: 'confirmed', label: 'Payer confirms delivery', kind: 'approval', role: 'payer' },
      { name: 'deadline', label: 'Delivery deadline passes', kind: 'after', defaultDays: 14 },
    ],
    release: 'confirmed',
    refund: 'deadline & !confirmed',
  },
  {
    id: 'committee',
    title: '2-of-3 committee payout',
    audience: 'DAOs, grant committees, treasuries',
    summary:
      'Any two of three signers approve → paid. Reuses an existing majority circuit (FAB-Genisis #65 on mainnet): no tape-out needed.',
    inputs: [
      { name: 'signer1', label: 'Signer 1 approves', kind: 'approval', role: 'custom' },
      { name: 'signer2', label: 'Signer 2 approves', kind: 'approval', role: 'custom' },
      { name: 'signer3', label: 'Signer 3 approves', kind: 'approval', role: 'custom' },
    ],
    release: 'atleast(2, signer1, signer2, signer3)',
    fixedCircuit: NET.committeeCircuit,
  },
];

export const CUSTOM_TEMPLATE: Template = {
  id: 'custom',
  title: 'Custom policy',
  audience: 'Anything else',
  summary: 'Declare inputs and write the release/refund logic yourself. It compiles to NAND gates and is taped out once.',
  inputs: [
    { name: 'payerOk', label: 'Payer approves', kind: 'approval', role: 'payer' },
    { name: 'arbiterOk', label: 'Arbiter approves', kind: 'approval', role: 'arbiter' },
    { name: 'deadline', label: 'Deadline passes', kind: 'after', defaultDays: 30 },
  ],
  release: 'payerOk | (arbiterOk & deadline)',
  refund: '',
};
