import type { Address } from 'viem';
import { NET } from '../config';

export type Role = 'payer' | 'payee' | 'arbiter' | 'custom';

/** `not` is how the input reads when the rule needs it to be false (e.g. "no dispute raised"). */
export type InputSpec =
  | { name: string; label: string; not?: string; kind: 'approval'; role: Role }
  | { name: string; label: string; not?: string; kind: 'after'; defaultDays: number };

export type Template = {
  id: string;
  title: string;
  /** Who it is for, in one line. */
  audience: string;
  /** What the payer and payee are called in this kind of deal. */
  parties: { payer: string; payee: string };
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
    parties: { payer: 'Client', payee: 'Freelancer' },
    summary:
      'Paid when the client accepts, or automatically once the review window ends with no dispute. Disputes go to an arbiter.',
    inputs: [
      { name: 'accepted', label: 'Client accepts the work', kind: 'approval', role: 'payer' },
      { name: 'disputed', label: 'Client raises a dispute', not: 'the client has not disputed', kind: 'approval', role: 'payer' },
      { name: 'reviewOver', label: 'Review window ends', kind: 'after', defaultDays: 7 },
      { name: 'arbiterPays', label: 'Arbiter rules for the freelancer', not: 'the arbiter has not ruled for the freelancer', kind: 'approval', role: 'arbiter' },
      { name: 'arbiterRefunds', label: 'Arbiter rules for the client', kind: 'approval', role: 'arbiter' },
    ],
    release: 'accepted | arbiterPays | (reviewOver & !disputed)',
    refund: 'arbiterRefunds & !arbiterPays',
  },
  {
    id: 'buyer-protection',
    title: 'Buyer protection',
    audience: 'P2P and social-commerce sellers, OTC desks',
    parties: { payer: 'Buyer', payee: 'Seller' },
    summary:
      'The seller is paid when the buyer confirms delivery. The seller can cancel for a full refund, and an arbiter settles disagreements.',
    inputs: [
      { name: 'buyerConfirms', label: 'Buyer confirms delivery', kind: 'approval', role: 'payer' },
      { name: 'arbiterPays', label: 'Arbiter rules for the seller', not: 'the arbiter has not ruled for the seller', kind: 'approval', role: 'arbiter' },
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
    parties: { payer: 'Payer', payee: 'Provider' },
    summary:
      'Released when the payer confirms delivery. If the deadline passes first, the payer gets the money back.',
    inputs: [
      { name: 'confirmed', label: 'Payer confirms delivery', not: 'the payer has not confirmed', kind: 'approval', role: 'payer' },
      { name: 'deadline', label: 'Delivery deadline passes', kind: 'after', defaultDays: 14 },
    ],
    release: 'confirmed',
    refund: 'deadline & !confirmed',
  },
  {
    id: 'committee',
    title: '2-of-3 committee payout',
    audience: 'DAOs, grant committees, treasuries',
    parties: { payer: 'Treasury', payee: 'Grantee' },
    summary:
      'Paid once any two of three signers approve. Uses an existing community circuit, so there is nothing to set up.',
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
  title: 'Custom rule',
  audience: 'Anything else',
  parties: { payer: 'Payer', payee: 'Payee' },
  summary: 'Write your own conditions. They compile to NAND gates and go onchain once.',
  inputs: [
    { name: 'payerOk', label: 'Payer approves', kind: 'approval', role: 'payer' },
    { name: 'arbiterOk', label: 'Arbiter approves', kind: 'approval', role: 'arbiter' },
    { name: 'deadline', label: 'Deadline passes', kind: 'after', defaultDays: 30 },
  ],
  release: 'payerOk | (arbiterOk & deadline)',
  refund: '',
};
